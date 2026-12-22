import { lagosMonth } from "../../crm/commission";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { hashPassword, newSecretToken } from "../../auth/crypto";
import { inBackground } from "../../auth/session";
import { longDate } from "../../billing/emails";
import { TRIAL_DAYS, trialSubscription } from "../../billing/state";
import type { AppEnv } from "../../env";
import { fail } from "../../errors";
import { newId, nowIso } from "../../ids";
import { sendEmail } from "../../mail";
import { contactExistingEmail, contactSetupEmail } from "../../crm/emails";
import { PROSPECT_COLUMNS, PROSPECT_JOINS, STAGES, loadProspect, prospectJson, stageOf, visibleTo, type ProspectRow, type Stage } from "../../crm/pipeline";
import { me, requireSales, type CrmEnv, type SalesUser } from "../../crm/session";
import { audit, issueSetupToken } from "../../crm/tokens";
import { emailField, json, nameField } from "../../validation";

const DAY = 24 * 60 * 60 * 1000;
const LAGOS_OFFSET = 60 * 60 * 1000; // Africa/Lagos is UTC+1 all year.
const bg = (c: Context<CrmEnv>, work: Promise<unknown>) => inBackground(c as unknown as Context<AppEnv>, work);

const optional = (max: number) =>
  z.string().trim().max(max, { error: `Use at most ${max} characters.` }).optional().nullable().transform((v) => v || null);
const optionalEmail = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .pipe(z.string().toLowerCase().pipe(z.email({ error: "Enter a valid email address." })).nullable());
const clientId = z.string().min(8).max(64).optional();

const prospectFields = {
  name: z.string({ error: "Enter the church's name." }).trim().min(2, { error: "Use at least 2 characters." }).max(120, { error: "Use at most 120 characters." }),
  denomination: optional(80),
  address: optional(200),
  cityId: z.string().optional().nullable(),
  contactName: optional(80),
  contactEmail: optionalEmail,
  contactPhone: optional(30),
};

const digits = (phone: string | null) => (phone ?? "").replace(/\D/g, "").slice(-10);

/** Midnight at the end of today in Lagos. */
function endOfToday(now = Date.now()): number {
  const local = now + LAGOS_OFFSET;
  return local - (local % DAY) + DAY - LAGOS_OFFSET;
}

async function checkCity(db: D1Database, cityId: string | null | undefined) {
  if (!cityId) return;
  const city = await db.prepare("SELECT 1 FROM cities WHERE id = ?").bind(cityId).first();
  if (!city) fail(400, "Please check the highlighted fields.", { fields: { cityId: "Choose a city from the list." } });
}

/** Leads in the same city with the same name, or with the same email or phone (PRD §12.4). */
async function possibleDuplicates(db: D1Database, p: { name: string; cityId: string | null; email: string | null; phone: string | null }) {
  const phone = digits(p.phone);
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, o.first_name || ' ' || o.last_name AS owner_name
         FROM prospects p LEFT JOIN sales_users o ON o.id = p.owner_id
        WHERE (lower(p.name) = lower(?) AND p.city_id IS ?)
           OR (? IS NOT NULL AND p.contact_email = ?)
           OR (length(?) >= 7 AND replace(replace(replace(replace(replace(p.contact_phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE '%' || ?)
        LIMIT 20`,
    )
    .bind(p.name, p.cityId, p.email, p.email, phone, phone)
    .all<{ id: string; name: string; owner_name: string | null }>();
  return results.map((r) => ({ id: r.id, name: r.name, owner: r.owner_name?.trim() || "No one (unassigned)" }));
}

async function activitiesFor(db: D1Database, prospectId: string) {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.type, a.body, a.occurred_at, a.due_at, a.completed_at, a.author_id, u.first_name || ' ' || u.last_name AS author_name
         FROM activities a LEFT JOIN sales_users u ON u.id = a.author_id
        WHERE a.prospect_id = ? ORDER BY COALESCE(a.due_at, a.occurred_at) DESC, a.created_at DESC LIMIT 200`,
    )
    .bind(prospectId)
    .all<{ id: string; type: string; body: string | null; occurred_at: string; due_at: string | null; completed_at: string | null; author_id: string | null; author_name: string | null }>();
  return results.map((a) => ({
    id: a.id,
    type: a.type,
    body: a.body,
    occurredAt: a.occurred_at,
    dueAt: a.due_at,
    completedAt: a.completed_at,
    author: a.author_id ? { id: a.author_id, name: a.author_name?.trim() } : null,
  }));
}

async function detail(c: Context<CrmEnv>, id: string, s: SalesUser) {
  const row = await loadProspect(c, id, s);
  return { prospect: prospectJson(row), activities: await activitiesFor(c.env.DB, id) };
}

/** Prospects, their visits and follow-ups, starting trials, and the dashboard (PRD §12.4, §12.7). */
export const crmPipeline = new Hono<CrmEnv>()
  .use(requireSales)

  /** Prospects the signed-in person can see. ?stage=trial ?q=grace ?owner=me */
  .get("/prospects", async (c) => {
    const s = me(c);
    const scope = visibleTo(s);
    const q = c.req.query("q")?.trim().toLowerCase();
    const stage = c.req.query("stage") as Stage | undefined;
    const mine = c.req.query("owner") === "me";
    const { results } = await c.env.DB.prepare(
      `SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS}
        WHERE ${scope.sql} ${mine ? "AND p.owner_id = ?" : ""} ${q ? "AND (lower(p.name) LIKE ? OR lower(p.contact_name) LIKE ? OR p.contact_phone LIKE ?)" : ""}
        ORDER BY p.updated_at DESC LIMIT 1000`,
    )
      .bind(...scope.params, ...(mine ? [s.id] : []), ...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : []))
      .all<ProspectRow>();
    const now = Date.now();
    const list = results.map((r) => prospectJson(r, now));
    return c.json({ prospects: stage && STAGES.includes(stage) ? list.filter((p) => p.stage === stage) : list });
  })

  /**
   * Log a church as a lead (usually on a visit). If it looks like one already in the CRM, the
   * answer is 409 possible_duplicate with the matches; send again with confirmDuplicate to add it anyway.
   */
  .post(
    "/prospects",
    json(
      z.object({
        ...prospectFields,
        consent: z.boolean().optional(),
        visited: z.boolean().default(true),
        note: optional(2000),
        confirmDuplicate: z.boolean().optional(),
        clientId,
      }),
    ),
    async (c) => {
      const s = me(c);
      const body = c.req.valid("json");
      const db = c.env.DB;
      if (body.clientId) {
        const existing = await db.prepare("SELECT id FROM prospects WHERE created_by = ? AND client_id = ?").bind(s.id, body.clientId).first<{ id: string }>();
        if (existing) return c.json(await detail(c, existing.id, s), 200);
      }
      await checkCity(db, body.cityId);
      const hasContact = body.contactEmail || body.contactPhone || body.contactName;
      if (hasContact && !body.consent) {
        fail(400, "Please check the highlighted fields.", { fields: { consent: "Confirm the contact agreed to be contacted by Qrono." } });
      }
      if (!body.confirmDuplicate) {
        const dupes = await possibleDuplicates(db, { name: body.name, cityId: body.cityId ?? null, email: body.contactEmail, phone: body.contactPhone });
        if (dupes.length) fail(409, "This church may already be in the CRM.", { code: "possible_duplicate", ...({ duplicates: dupes } as object) });
      }
      const id = newId();
      const now = nowIso();
      await db.batch([
        db
          .prepare(
            `INSERT INTO prospects (id, name, denomination, address, city_id, contact_name, contact_email, contact_phone, consent_confirmed_at, owner_id, source, client_id, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'fsa', ?, ?)`,
          )
          .bind(id, body.name, body.denomination, body.address, body.cityId ?? null, body.contactName, body.contactEmail, body.contactPhone, hasContact ? now : null, s.id, body.clientId ?? null, s.id),
        ...(body.visited ? [db.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'visit', ?, ?)").bind(newId(), id, s.id, body.note, now)] : []),
        ...(!body.visited && body.note ? [db.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'note', ?, ?)").bind(newId(), id, s.id, body.note, now)] : []),
      ]);
      return c.json(await detail(c, id, s), 201);
    },
  )

  .get("/prospects/:id", async (c) => c.json(await detail(c, c.req.param("id"), me(c))))

  .patch("/prospects/:id", json(z.object({ ...prospectFields, consent: z.boolean().optional() }).partial()), async (c) => {
    const s = me(c);
    const row = await loadProspect(c, c.req.param("id"), s);
    const body = c.req.valid("json");
    await checkCity(c.env.DB, body.cityId);
    const next = {
      name: body.name ?? row.name,
      denomination: body.denomination !== undefined ? body.denomination : row.denomination,
      address: body.address !== undefined ? body.address : row.address,
      city_id: body.cityId !== undefined ? body.cityId : row.city_id,
      contact_name: body.contactName !== undefined ? body.contactName : row.contact_name,
      contact_email: body.contactEmail !== undefined ? body.contactEmail : row.contact_email,
      contact_phone: body.contactPhone !== undefined ? body.contactPhone : row.contact_phone,
    };
    const contactChanged = next.contact_email !== row.contact_email || next.contact_phone !== row.contact_phone;
    if (contactChanged && (next.contact_email || next.contact_phone) && !body.consent && !row.consent_confirmed_at) {
      fail(400, "Please check the highlighted fields.", { fields: { consent: "Confirm the contact agreed to be contacted by Qrono." } });
    }
    await c.env.DB.prepare(
      `UPDATE prospects SET name = ?, denomination = ?, address = ?, city_id = ?, contact_name = ?, contact_email = ?, contact_phone = ?,
              consent_confirmed_at = COALESCE(consent_confirmed_at, ?), updated_at = ? WHERE id = ?`,
    )
      .bind(next.name, next.denomination, next.address, next.city_id, next.contact_name, next.contact_email, next.contact_phone, body.consent ? nowIso() : null, nowIso(), row.id)
      .run();
    return c.json(await detail(c, row.id, s));
  })

  /** The lead said no, or went quiet. Only before a trial starts. */
  .post("/prospects/:id/lost", json(z.object({ reason: z.string().trim().min(3, { error: "Say briefly why." }).max(500) })), async (c) => {
    const s = me(c);
    const row = await loadProspect(c, c.req.param("id"), s);
    if (row.team_id) fail(409, "This church already has a Qrono team, so it can't be marked lost.");
    const { reason } = c.req.valid("json");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE prospects SET status = 'lost', lost_reason = ?, updated_at = ? WHERE id = ?").bind(reason, nowIso(), row.id),
      c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)").bind(newId(), row.id, s.id, `Marked lost: ${reason}`, nowIso()),
    ]);
    return c.json(await detail(c, row.id, s));
  })

  .post("/prospects/:id/reopen", async (c) => {
    const s = me(c);
    const row = await loadProspect(c, c.req.param("id"), s);
    if (row.status !== "lost") fail(409, "This lead isn't marked lost.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE prospects SET status = 'open', lost_reason = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), row.id),
      c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', 'Reopened', ?)").bind(newId(), row.id, s.id, nowIso()),
    ]);
    return c.json(await detail(c, row.id, s));
  })

  /** A visit, call, note or follow-up reminder. Visits and calls can be logged after the fact (offline, later sync). */
  .post(
    "/prospects/:id/activities",
    json(
      z
        .object({
          type: z.enum(["visit", "call", "note", "follow_up"], { error: "Choose what happened." }),
          body: optional(2000),
          occurredAt: z.string().optional().refine((v) => !v || !Number.isNaN(Date.parse(v)), "Choose a valid date and time."),
          dueAt: z.string().optional().refine((v) => !v || !Number.isNaN(Date.parse(v)), "Choose a valid date and time."),
          clientId,
        })
        .superRefine((v, ctx) => {
          if (v.type === "follow_up" && !v.dueAt) ctx.addIssue({ code: "custom", path: ["dueAt"], message: "Choose when to follow up." });
          if ((v.type === "note") && !v.body) ctx.addIssue({ code: "custom", path: ["body"], message: "Write the note." });
        }),
    ),
    async (c) => {
      const s = me(c);
      const row = await loadProspect(c, c.req.param("id"), s);
      const body = c.req.valid("json");
      if (body.clientId) {
        const dup = await c.env.DB.prepare("SELECT 1 FROM activities WHERE author_id = ? AND client_id = ?").bind(s.id, body.clientId).first();
        if (dup) return c.json(await detail(c, row.id, s));
      }
      const occurred = body.occurredAt ? new Date(Math.min(Date.parse(body.occurredAt), Date.now())).toISOString() : nowIso();
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at, due_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
          newId(),
          row.id,
          s.id,
          body.type,
          body.body,
          occurred,
          body.dueAt ? new Date(body.dueAt).toISOString() : null,
          body.clientId ?? null,
        ),
        c.env.DB.prepare("UPDATE prospects SET updated_at = ? WHERE id = ?").bind(nowIso(), row.id),
      ]);
      return c.json(await detail(c, row.id, s), 201);
    },
  )

  /** Tick off a follow-up. */
  .post("/activities/:id/done", async (c) => {
    const s = me(c);
    const a = await c.env.DB.prepare("SELECT prospect_id FROM activities WHERE id = ? AND type = 'follow_up'").bind(c.req.param("id")).first<{ prospect_id: string }>();
    if (!a) fail(404, "Follow-up not found.");
    await loadProspect(c, a.prospect_id, s);
    await c.env.DB.prepare("UPDATE activities SET completed_at = COALESCE(completed_at, ?) WHERE id = ?").bind(nowIso(), c.req.param("id")).run();
    return c.json(await detail(c, a.prospect_id, s));
  })

  /**
   * PRD §12.4: start a 7-day trial for the church. Qrono creates its team, credits the prospect's
   * agent, and emails the contact a link to choose a password and take over as the team's Admin.
   */
  .post(
    "/prospects/:id/start-trial",
    json(
      z.object({
        teamName: z.string().trim().min(2, { error: "Use at least 2 characters." }).max(80, { error: "Use at most 80 characters." }).optional(),
        contactFirstName: nameField("contact's first name"),
        contactLastName: nameField("contact's last name"),
        contactEmail: emailField,
        contactPhone: optional(30),
        organisationType: z.enum(["church", "company", "other"]).default("church"),
        consent: z.literal(true, { error: "Confirm the contact agreed to Qrono setting up their team." }),
      }),
    ),
    async (c) => {
      const s = me(c);
      const db = c.env.DB;
      const row = await loadProspect(c, c.req.param("id"), s);
      if (row.team_id) fail(409, "This church already has a Qrono team.", { code: "has_team" });
      const body = c.req.valid("json");

      // A church that already signed up (with this email) is claimed, not set up again (PRD §12.5).
      const existingTeam = await db
        .prepare("SELECT t.name FROM teams t JOIN users u ON u.id = t.created_by WHERE u.email = ? LIMIT 1")
        .bind(body.contactEmail)
        .first<{ name: string }>();
      if (existingTeam) {
        fail(409, `${existingTeam.name} is already on Qrono with this email. If they signed up without your code, you can claim it.`, { code: "team_exists" });
      }

      const owner = row.owner_id ?? s.id;
      const agent = (await db.prepare("SELECT id, first_name, last_name, agent_code FROM sales_users WHERE id = ?").bind(owner).first<{ id: string; first_name: string; last_name: string; agent_code: string }>())!;
      const existingUser = await db.prepare("SELECT id, first_name FROM users WHERE email = ? AND deleted_at IS NULL").bind(body.contactEmail).first<{ id: string; first_name: string }>();
      const userId = existingUser?.id ?? newId();
      const teamId = newId();
      const teamName = body.teamName ?? row.name;
      const now = nowIso();
      const city = row.city_id ? await db.prepare("SELECT name, state FROM cities WHERE id = ?").bind(row.city_id).first<{ name: string; state: string }>() : null;

      await db.batch([
        ...(existingUser
          ? []
          : [
              db
                .prepare("INSERT INTO users (id, first_name, last_name, email, phone, password_hash) VALUES (?, ?, ?, ?, ?, ?)")
                .bind(userId, body.contactFirstName, body.contactLastName, body.contactEmail, body.contactPhone, await hashPassword(newSecretToken())),
            ]),
        db
          .prepare(
            `INSERT INTO teams (id, name, created_by, timezone, organisation_type, city, state, heard_about_us, agent_code_entered, created_via)
             VALUES (?, ?, ?, 'Africa/Lagos', ?, ?, ?, 'field_agent', ?, 'fsa')`,
          )
          .bind(teamId, teamName, userId, body.organisationType, city?.name ?? null, city?.state ?? null, agent.agent_code),
        db.prepare("INSERT INTO team_memberships (id, team_id, user_id, role, status) VALUES (?, ?, ?, 'approver', 'active')").bind(newId(), teamId, userId),
        trialSubscription(db, teamId),
        db.prepare("INSERT INTO attributions (id, team_id, sales_user_id, method, agent_code_used) VALUES (?, ?, ?, 'fsa_started', ?)").bind(newId(), teamId, agent.id, agent.agent_code),
        db
          .prepare(
            `UPDATE prospects SET team_id = ?, owner_id = ?, status = 'open', lost_reason = NULL, contact_name = ?, contact_email = ?, contact_phone = COALESCE(?, contact_phone),
                    consent_confirmed_at = COALESCE(consent_confirmed_at, ?), setup_sent_at = ?, setup_reminded_at = NULL, updated_at = ? WHERE id = ?`,
          )
          .bind(teamId, owner, `${body.contactFirstName} ${body.contactLastName}`, body.contactEmail, body.contactPhone, now, existingUser ? null : now, now, row.id),
        db
          .prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)")
          .bind(newId(), row.id, s.id, `Started a ${TRIAL_DAYS}-day trial: ${teamName}, with ${body.contactFirstName} ${body.contactLastName} as Admin`, now),
      ]);
      await audit(db, s.id, "trial_started", "team", teamId, { prospectId: row.id, creditedTo: agent.id });

      const trialEnds = longDate(new Date(Date.now() + TRIAL_DAYS * DAY).toISOString(), "Africa/Lagos");
      const agentName = `${agent.first_name} ${agent.last_name}`.trim();
      if (existingUser) {
        bg(c, sendEmail(c.env, { to: body.contactEmail, ...contactExistingEmail(existingUser.first_name, agentName, teamName, trialEnds, `${c.env.APP_ORIGIN}/login`) }));
      } else {
        const token = await issueSetupToken(db, userId);
        bg(c, sendEmail(c.env, { to: body.contactEmail, ...contactSetupEmail(body.contactFirstName, agentName, teamName, trialEnds, `${c.env.APP_ORIGIN}/welcome?token=${encodeURIComponent(token)}`) }));
      }
      return c.json(await detail(c, row.id, s), 201);
    },
  )

  /** Send the church contact a fresh link to choose their password. */
  .post("/prospects/:id/resend-setup", async (c) => {
    const s = me(c);
    const row = await loadProspect(c, c.req.param("id"), s);
    const json = prospectJson(row);
    if (!json.team?.waitingForContact) fail(409, "The contact has already set up their account.", { code: "already_set_up" });
    const user = await c.env.DB.prepare("SELECT u.id, u.first_name, u.email FROM teams t JOIN users u ON u.id = t.created_by WHERE t.id = ?").bind(row.team_id).first<{ id: string; first_name: string; email: string }>();
    if (!user) fail(404, "The team's contact wasn't found.");
    const token = await issueSetupToken(c.env.DB, user.id);
    const agent = await c.env.DB.prepare("SELECT first_name, last_name FROM sales_users WHERE id = ?").bind(row.owner_id ?? s.id).first<{ first_name: string; last_name: string }>();
    await sendEmail(c.env, {
      to: user.email,
      ...contactSetupEmail(user.first_name, `${agent?.first_name ?? ""} ${agent?.last_name ?? ""}`.trim(), row.team_name ?? row.name, longDate(row.sub_trial_ends_at!, "Africa/Lagos"), `${c.env.APP_ORIGIN}/welcome?token=${encodeURIComponent(token)}`),
    });
    await c.env.DB.prepare("UPDATE prospects SET setup_sent_at = ?, setup_reminded_at = NULL WHERE id = ?").bind(nowIso(), row.id).run();
    return c.json({ sent: true });
  })

  /** PRD §12.7: "My sales" for everyone, plus "My team" totals for City Leads and the Head of Sales. */
  .get("/dashboard", async (c) => {
    const s = me(c);
    const db = c.env.DB;
    const now = Date.now();
    const scope = visibleTo(s);
    const { results } = await db.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS} WHERE ${scope.sql}`).bind(...scope.params).all<ProspectRow>();
    const mine = results.filter((r) => r.owner_id === s.id);

    const counts = (rows: ProspectRow[]) => {
      const out = Object.fromEntries(STAGES.map((st) => [st, 0])) as Record<Stage, number>;
      for (const r of rows) out[stageOf(r, now)] += 1;
      return out;
    };
    const myCounts = counts(mine);
    // Trials that count for me: teams I'm credited for (not ones I was only asked to help with).
    const withTeams = mine.filter((r) => r.team_id && r.credited_to_id === s.id);
    const converted = withTeams.filter((r) => r.sub_first_paid_at).length;

    const trialsEndingSoon = mine
      .filter((r) => stageOf(r, now) === "trial" && Date.parse(r.sub_trial_ends_at!) - now <= 3 * DAY)
      .sort((a, b) => Date.parse(a.sub_trial_ends_at!) - Date.parse(b.sub_trial_ends_at!))
      .map((r) => ({ id: r.id, name: r.name, trialEndsAt: r.sub_trial_ends_at }));
    const waitingForContact = mine.filter((r) => prospectJson(r, now).team?.waitingForContact).map((r) => ({ id: r.id, name: r.name, since: r.setup_sent_at }));

    const { results: followUps } = await db
      .prepare(
        `SELECT a.id, a.body, a.due_at, p.id AS prospect_id, p.name AS prospect_name
           FROM activities a JOIN prospects p ON p.id = a.prospect_id
          WHERE a.type = 'follow_up' AND a.completed_at IS NULL AND p.owner_id = ? AND a.due_at < ?
          ORDER BY a.due_at LIMIT 50`,
      )
      .bind(s.id, new Date(endOfToday(now)).toISOString())
      .all<{ id: string; body: string | null; due_at: string; prospect_id: string; prospect_name: string }>();
    const upcoming = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM activities a JOIN prospects p ON p.id = a.prospect_id
          WHERE a.type = 'follow_up' AND a.completed_at IS NULL AND p.owner_id = ? AND a.due_at >= ? AND a.due_at < ?`,
      )
      .bind(s.id, new Date(endOfToday(now)).toISOString(), new Date(endOfToday(now) + 7 * DAY).toISOString())
      .first<{ n: number }>();

    // Revenue credited to me (PRD §12.3). Months follow Lagos time.
    const local = new Date(now + LAGOS_OFFSET);
    const monthStart = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - LAGOS_OFFSET).toISOString();
    const revenue = await db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN paid_at >= ? THEN amount_kobo ELSE 0 END), 0) AS month, COALESCE(SUM(amount_kobo), 0) AS total
           FROM payments WHERE credited_to = ? AND status = 'succeeded'`,
      )
      .bind(monthStart, s.id)
      .first<{ month: number; total: number }>();

    const team =
      s.role === "fsa"
        ? null
        : {
            counts: counts(results),
            people: (
              await db
                .prepare(s.role === "head_of_sales" ? "SELECT COUNT(*) AS n FROM sales_users WHERE status = 'active'" : "SELECT COUNT(*) AS n FROM sales_users WHERE status = 'active' AND reports_to_id = ?")
                .bind(...(s.role === "head_of_sales" ? [] : [s.id]))
                .first<{ n: number }>()
            )?.n ?? 0,
          };

    // What they've earned in commission this month (PRD §12.3).
    const commissionMonth = await c.env.DB.prepare("SELECT COALESCE(SUM(amount_kobo), 0) AS n FROM commission_lines WHERE sales_user_id = ? AND month = ?")
      .bind(s.id, lagosMonth(now))
      .first<{ n: number }>();
    return c.json({
      me: { agentCode: s.agentCode, firstName: s.firstName, role: s.role },
      counts: myCounts,
      conversion: { trialsStarted: withTeams.length, paid: converted, rate: withTeams.length ? converted / withTeams.length : null },
      revenue: { monthKobo: revenue?.month ?? 0, totalKobo: revenue?.total ?? 0 },
      commission: { monthKobo: commissionMonth?.n ?? 0, month: lagosMonth(now) },
      trialsEndingSoon,
      waitingForContact,
      followUps: followUps.map((f) => ({ id: f.id, body: f.body, dueAt: f.due_at, overdue: Date.parse(f.due_at) < now, prospect: { id: f.prospect_id, name: f.prospect_name } })),
      upcomingFollowUps: upcoming?.n ?? 0,
      team,
    });
  });
