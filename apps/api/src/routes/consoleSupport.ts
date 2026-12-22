import { Hono, type Context } from "hono";
import { z } from "zod";
import { deleteAccount, deletionBlockers } from "../accountDeletion";
import { inBackground } from "../auth/session";
import { standing, type SubscriptionRow } from "../billing/state";
import { requireStaff, staffAudit, type ConsoleEnv, type Staff } from "../console/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId, nowIso } from "../ids";
import { notifyNote } from "../inbox";
import { layout, sendEmail } from "../mail";
import { json } from "../validation";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** NDPA: answer a data request within 30 days. */
const ANSWER_WITHIN_DAYS = 30;
const asApp = (c: Context<ConsoleEnv>) => c as unknown as Context<AppEnv>;
const reasonField = z.string({ error: "Say why." }).trim().min(3, { error: "Say briefly why." }).max(500);
const askedViaField = z.string({ error: "Say how they asked." }).trim().min(3, { error: "Say how they asked, and how you know it's them." }).max(500);

interface AccessRow {
  id: string;
  staff_user_id: string;
  team_id: string;
  reason: string;
  starts_at: string;
  ends_at: string;
  ended_early_at: string | null;
  first_name?: string;
  last_name?: string;
}

/** Support access windows open right now on a team. */
export async function openAccess(db: D1Database, teamId: string, now = nowIso()) {
  const { results } = await db
    .prepare(
      `SELECT a.*, s.first_name, s.last_name FROM support_access a JOIN staff_users s ON s.id = a.staff_user_id
        WHERE a.team_id = ? AND a.ended_early_at IS NULL AND a.ends_at > ? ORDER BY a.starts_at DESC`,
    )
    .bind(teamId, now)
    .all<AccessRow>();
  return results.map((a) => ({ id: a.id, staffUserId: a.staff_user_id, staff: `${a.first_name} ${a.last_name}`, reason: a.reason, startsAt: a.starts_at, endsAt: a.ends_at }));
}

/** Seeing inside a team needs your own open support access to it (PRD §13.4). */
async function requireAccess(c: Context<ConsoleEnv>, staff: Staff, teamId: string) {
  const open = (await openAccess(c.env.DB, teamId)).find((a) => a.staffUserId === staff.id);
  if (!open) fail(403, "Open support access to this team first.", { code: "support_access_required" });
  return open;
}

/** Monthly recurring revenue and paying teams by plan (yearly plans count as a twelfth). */
export async function recurring(db: D1Database, now = Date.now()) {
  const { results } = await db
    .prepare(
      `SELECT s.*, p.name AS plan_name, p.monthly_price_kobo, p.annual_price_kobo FROM subscriptions s JOIN plans p ON p.id = s.plan_id
        WHERE s.first_paid_at IS NOT NULL AND s.status = 'active'`,
    )
    .all<SubscriptionRow & { plan_name: string; monthly_price_kobo: number | null; annual_price_kobo: number | null }>();
  let monthlyKobo = 0;
  let pastDue = 0;
  const byPlan: Record<string, number> = {};
  for (const s of results) {
    const state = standing(s, now).state;
    if (state !== "active" && state !== "past_due") continue;
    if (state === "past_due") pastDue++;
    byPlan[s.plan_name] = (byPlan[s.plan_name] ?? 0) + 1;
    monthlyKobo += s.billing_cycle === "annual" ? Math.round((s.annual_price_kobo ?? 0) / 12) : (s.monthly_price_kobo ?? 0);
  }
  return { monthlyKobo, payingTeams: Object.values(byPlan).reduce((a, b) => a + b, 0), byPlan, pastDue };
}

/** Monday 00:00 Lagos time of the week `iso` falls in, as YYYY-MM-DD. */
function weekOf(ms: number): string {
  const lagos = new Date(ms + HOUR);
  const back = (lagos.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** Support access, view as customer, Numbers, and NDPA data requests (PRD §13.4, §13.8 phase 3). */
export const consoleSupport = new Hono<ConsoleEnv>()
  // ── Support access ──
  .post("/teams/:id/support-access", json(z.object({ hours: z.number().int().min(1).max(24, { error: "At most 24 hours." }), reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "support");
    const { hours, reason } = c.req.valid("json");
    const db = c.env.DB;
    const team = await db.prepare("SELECT id, name FROM teams WHERE id = ?").bind(c.req.param("id")).first<{ id: string; name: string }>();
    if (!team) fail(404, "No team with that ID.");
    if ((await openAccess(db, team.id)).some((a) => a.staffUserId === staff.id)) fail(409, "You already have support access to this team.");
    const now = Date.now();
    const access = { id: newId(), startsAt: new Date(now).toISOString(), endsAt: new Date(now + hours * HOUR).toISOString() };
    await db.prepare("INSERT INTO support_access (id, staff_user_id, team_id, reason, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(access.id, staff.id, team.id, reason, access.startsAt, access.endsAt)
      .run();

    // The team's Admins are told who looked, when and why (PRD §13.4, open question 18).
    const { results: admins } = await db
      .prepare("SELECT u.id, u.first_name, u.email FROM team_memberships m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? AND m.status = 'active' AND m.role = 'approver'")
      .bind(team.id)
      .all<{ id: string; first_name: string; email: string }>();
    const title = "Qrono support is looking at your team";
    const body = `${staff.firstName} from Qrono support can see ${team.name}'s programs and messages for ${hours} ${hours === 1 ? "hour" : "hours"}. Why: ${reason}`;
    inBackground(asApp(c), notifyNote(c.env, admins.map((a) => a.id), { kind: "support_access", teamId: team.id, title, body }));
    for (const a of admins) {
      const text = `Hi ${a.first_name},\n\n${body}\n\nThey can't change anything. If you didn't ask Qrono for help, reply to this email.`;
      inBackground(
        asApp(c),
        sendEmail(c.env, { to: a.email, subject: title, text, html: layout(title, body, "", "", "They can't change anything. If you didn't ask Qrono for help, reply to this email.") }),
      );
    }
    await staffAudit(c, { staffUserId: staff.id, action: "support_access.opened", subjectType: "team", subjectId: team.id, reason, after: { hours, endsAt: access.endsAt, adminsTold: admins.length } });
    return c.json({ access: { ...access, reason } }, 201);
  })

  .post("/support-access/:id/end", async (c) => {
    const staff = requireStaff(c, "support");
    const row = await c.env.DB.prepare("SELECT * FROM support_access WHERE id = ?").bind(c.req.param("id")).first<AccessRow>();
    if (!row) fail(404, "No support access with that ID.");
    if (row.staff_user_id !== staff.id && !staff.roles.includes("owner")) fail(403, "Only the person who opened it, or an Owner, can end it.");
    if (row.ended_early_at || row.ends_at <= nowIso()) fail(409, "This support access has already ended.");
    await c.env.DB.prepare("UPDATE support_access SET ended_early_at = ? WHERE id = ?").bind(nowIso(), row.id).run();
    await staffAudit(c, { staffUserId: staff.id, action: "support_access.ended", subjectType: "team", subjectId: row.team_id });
    return c.json({ ended: true });
  })

  .get("/teams/:id/support-access", async (c) => {
    const staff = requireStaff(c);
    const open = await openAccess(c.env.DB, c.req.param("id"));
    return c.json({ open, mine: open.find((a) => a.staffUserId === staff.id) ?? null });
  })

  // ── View as customer (read only, needs support access) ──
  .get("/teams/:id/customer", async (c) => {
    const staff = requireStaff(c, "support");
    const teamId = c.req.param("id");
    const access = await requireAccess(c, staff, teamId);
    const { results } = await c.env.DB.prepare(
      `SELECT e.id, e.name, e.status, e.start_at, e.end_at,
              (SELECT COUNT(*) FROM tasks t WHERE t.event_id = e.id) AS items,
              (SELECT COUNT(*) FROM event_participants p WHERE p.event_id = e.id) AS people
         FROM events e WHERE e.team_id = ? ORDER BY e.start_at DESC LIMIT 60`,
    )
      .bind(teamId)
      .all<{ id: string; name: string; status: string; start_at: string; end_at: string; items: number; people: number }>();
    await staffAudit(c, { staffUserId: staff.id, action: "team.viewed_as_customer", subjectType: "team", subjectId: teamId });
    return c.json({
      access,
      events: results.map((e) => ({ id: e.id, name: e.name, status: e.status, startAt: e.start_at, endAt: e.end_at, items: e.items, people: e.people })),
    });
  })

  .get("/teams/:id/customer/events/:eventId", async (c) => {
    const staff = requireStaff(c, "support");
    const teamId = c.req.param("id");
    const access = await requireAccess(c, staff, teamId);
    const db = c.env.DB;
    const event = await db
      .prepare("SELECT id, name, description, status, start_at, end_at, timezone, progression_mode FROM events WHERE id = ? AND team_id = ?")
      .bind(c.req.param("eventId"), teamId)
      .first<{ id: string; name: string; description: string | null; status: string; start_at: string; end_at: string; timezone: string; progression_mode: string }>();
    if (!event) fail(404, "No event with that ID in this team.");
    const name = "COALESCE(u.first_name || ' ' || u.last_name, p.guest_name, p.guest_email, 'Someone')";
    const [stages, tasks, people, comments, broadcasts, approvers] = await Promise.all([
      db.prepare("SELECT id, name, venue FROM stages WHERE event_id = ? ORDER BY sort_order").bind(event.id).all<{ id: string; name: string; venue: string | null }>(),
      db
        .prepare(
          `SELECT id, stage_id, title, description, planned_start_at, duration_minutes, status, actual_start_at, actual_end_at
             FROM tasks WHERE event_id = ? ORDER BY sort_order`,
        )
        .bind(event.id)
        .all<{ id: string; stage_id: string | null; title: string; description: string | null; planned_start_at: string | null; duration_minutes: number; status: string; actual_start_at: string | null; actual_end_at: string | null }>(),
      db
        .prepare(
          `SELECT a.task_id, ${name} AS name, p.response FROM task_assignments a JOIN event_participants p ON p.id = a.participant_id LEFT JOIN users u ON u.id = p.user_id
            WHERE p.event_id = ? ORDER BY a.roll_call_order`,
        )
        .bind(event.id)
        .all<{ task_id: string; name: string; response: string | null }>(),
      db
        .prepare(
          `SELECT c.task_id, c.body, c.created_at, u.first_name || ' ' || u.last_name AS author FROM comments c JOIN tasks t ON t.id = c.task_id LEFT JOIN users u ON u.id = c.author_id
            WHERE t.event_id = ? AND c.deleted_at IS NULL ORDER BY c.created_at`,
        )
        .bind(event.id)
        .all<{ task_id: string; body: string; created_at: string; author: string | null }>(),
      db
        .prepare(
          `SELECT b.body, b.audience, b.sent_at, u.first_name || ' ' || u.last_name AS sender FROM broadcasts b LEFT JOIN users u ON u.id = b.sent_by
            WHERE b.event_id = ? AND b.deleted_at IS NULL ORDER BY b.sent_at`,
        )
        .bind(event.id)
        .all<{ body: string; audience: string; sent_at: string; sender: string | null }>(),
      db
        .prepare("SELECT u.first_name || ' ' || u.last_name AS name, a.approved_at FROM event_approvers a JOIN users u ON u.id = a.user_id WHERE a.event_id = ?")
        .bind(event.id)
        .all<{ name: string; approved_at: string | null }>(),
    ]);
    await staffAudit(c, { staffUserId: staff.id, action: "event.viewed_as_customer", subjectType: "team", subjectId: teamId, after: { eventId: event.id, event: event.name } });
    const itemsFor = (stageId: string | null) =>
      tasks.results
        .filter((t) => t.stage_id === stageId)
        .map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          startsAt: t.planned_start_at,
          minutes: t.duration_minutes,
          status: t.status,
          startedAt: t.actual_start_at,
          endedAt: t.actual_end_at,
          people: people.results.filter((p) => p.task_id === t.id).map((p) => ({ name: p.name, response: p.response })),
          comments: comments.results.filter((m) => m.task_id === t.id).map((m) => ({ author: m.author ?? "Deleted user", body: m.body, at: m.created_at })),
        }));
    const hasLoose = tasks.results.some((t) => !t.stage_id);
    return c.json({
      access,
      event: { id: event.id, name: event.name, description: event.description, status: event.status, startAt: event.start_at, endAt: event.end_at, timezone: event.timezone, progression: event.progression_mode },
      approvers: approvers.results.map((a) => ({ name: a.name, approvedAt: a.approved_at })),
      stages: [...(hasLoose ? [{ id: null, name: "Program", venue: null, items: itemsFor(null) }] : []), ...stages.results.map((s) => ({ id: s.id, name: s.name, venue: s.venue, items: itemsFor(s.id) }))],
      broadcasts: broadcasts.results.map((b) => ({ body: b.body, audience: b.audience, at: b.sent_at, sender: b.sender ?? "Deleted user" })),
    });
  })

  // ── Numbers (Owners) ──
  .get("/numbers", async (c) => {
    requireStaff(c, "owner");
    const db = c.env.DB;
    const now = Date.now();
    const since = new Date(now - 12 * 7 * DAY).toISOString();
    const [teams, firstPaid, money, trialsEnded, churned, cancelling, snapshot] = await Promise.all([
      db.prepare("SELECT created_at, created_via FROM teams WHERE created_at >= ?").bind(since).all<{ created_at: string; created_via: string }>(),
      db.prepare("SELECT first_paid_at FROM subscriptions WHERE first_paid_at >= ?").bind(since).all<{ first_paid_at: string }>(),
      db
        .prepare(
          `SELECT substr(paid_at, 1, 7) AS month, SUM(amount_kobo) AS total, COUNT(*) AS n FROM payments
            WHERE status = 'succeeded' AND refunded_at IS NULL AND paid_at >= ? GROUP BY month ORDER BY month`,
        )
        .bind(new Date(now - 190 * DAY).toISOString())
        .all<{ month: string; total: number; n: number }>(),
      // Trials that ended in the last 90 days, and how many of those teams went on to pay.
      db
        .prepare(
          `SELECT COUNT(*) AS ended, SUM(CASE WHEN s.first_paid_at IS NOT NULL THEN 1 ELSE 0 END) AS paid
             FROM subscriptions s JOIN teams t ON t.id = s.team_id
            WHERE s.trial_ends_at < ? AND s.trial_ends_at >= ? AND t.created_via = 'self_signup'`,
        )
        .bind(new Date(now).toISOString(), new Date(now - 90 * DAY).toISOString())
        .first<{ ended: number; paid: number | null }>(),
      db.prepare("SELECT * FROM subscriptions WHERE first_paid_at IS NOT NULL").all<SubscriptionRow>(),
      db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE first_paid_at IS NOT NULL AND status = 'active' AND cancel_at_period_end = 1 AND current_period_end > ?").bind(new Date(now).toISOString()).first<{ n: number }>(),
      db.prepare("SELECT date, counts_by_stage FROM metric_snapshots WHERE scope = 'national' ORDER BY date DESC LIMIT 1").first<{ date: string; counts_by_stage: string }>(),
    ]);
    const weeks: { week: string; signups: number; viaAgents: number; firstPayments: number }[] = [];
    for (let i = 11; i >= 0; i--) weeks.push({ week: weekOf(now - i * 7 * DAY), signups: 0, viaAgents: 0, firstPayments: 0 });
    const at = (iso: string) => weeks.find((w) => w.week === weekOf(Date.parse(iso)));
    for (const t of teams.results) {
      const w = at(t.created_at);
      if (!w) continue;
      w.signups++;
      if (t.created_via !== "self_signup") w.viaAgents++;
    }
    for (const s of firstPaid.results) {
      const w = at(s.first_paid_at);
      if (w) w.firstPayments++;
    }
    const lapsed = churned.results.filter((s) => standing(s, now).state === "read_only").length;
    return c.json({
      asOf: new Date(now).toISOString(),
      recurring: await recurring(db, now),
      trialConversion: { ended: trialsEnded?.ended ?? 0, paid: trialsEnded?.paid ?? 0 },
      cancelling: cancelling?.n ?? 0,
      lapsed,
      weeks,
      months: money.results.map((m) => ({ month: m.month, totalKobo: m.total, payments: m.n })),
      pipeline: snapshot ? { date: snapshot.date, byStage: JSON.parse(snapshot.counts_by_stage) as Record<string, number> } : null,
    });
  })

  // ── NDPA data requests (Owners) ──
  .get("/data-requests", async (c) => {
    requireStaff(c, "owner");
    const { results } = await c.env.DB.prepare(
      `SELECT r.*, u.first_name, u.last_name, u.deleted_at, s.first_name AS by_first, s.last_name AS by_last
         FROM data_requests r JOIN users u ON u.id = r.user_id LEFT JOIN staff_users s ON s.id = r.created_by
        ORDER BY CASE r.status WHEN 'waiting' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 100`,
    ).all<{ id: string; kind: string; user_id: string; email_at_request: string; asked_via: string; status: string; note: string | null; created_at: string; completed_at: string | null; first_name: string; last_name: string; deleted_at: string | null; by_first: string | null; by_last: string | null }>();
    return c.json({
      requests: results.map((r) => ({
        id: r.id,
        kind: r.kind,
        user: { id: r.user_id, name: r.deleted_at ? null : `${r.first_name} ${r.last_name}`, email: r.email_at_request, deleted: Boolean(r.deleted_at) },
        askedVia: r.asked_via,
        status: r.status,
        note: r.note,
        createdAt: r.created_at,
        dueBy: new Date(Date.parse(r.created_at) + ANSWER_WITHIN_DAYS * DAY).toISOString(),
        completedAt: r.completed_at,
        by: r.by_first ? `${r.by_first} ${r.by_last}` : null,
      })),
    });
  })

  /** Everything Qrono holds about a person, as JSON they can be sent. */
  .post("/users/:id/export", json(z.object({ askedVia: askedViaField })), async (c) => {
    const staff = requireStaff(c, "owner");
    const db = c.env.DB;
    const user = await db
      .prepare("SELECT id, first_name, last_name, email, phone, email_verified_at, created_at, deleted_at FROM users WHERE id = ?")
      .bind(c.req.param("id"))
      .first<{ id: string; first_name: string; last_name: string; email: string; phone: string | null; email_verified_at: string | null; created_at: string; deleted_at: string | null }>();
    if (!user) fail(404, "No person with that ID.");
    if (user.deleted_at) fail(409, "This account has been deleted; nothing personal is left to export.");
    const all = <T,>(sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).all<T>().then((r) => r.results);
    const [teams, parts, comments, broadcasts, approvals, signIns, devices, billing] = await Promise.all([
      all("SELECT t.name AS team, m.role, m.status, m.created_at AS joined_at FROM team_memberships m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ?", user.id),
      all(
        `SELECT e.name AS event, e.start_at, p.response, p.decline_reason, p.responded_at, (SELECT group_concat(k.title, '; ') FROM task_assignments a JOIN tasks k ON k.id = a.task_id WHERE a.participant_id = p.id) AS parts
           FROM event_participants p JOIN events e ON e.id = p.event_id WHERE p.user_id = ? ORDER BY e.start_at`,
        user.id,
      ),
      all("SELECT e.name AS event, k.title AS item, c.body, c.created_at FROM comments c JOIN tasks k ON k.id = c.task_id JOIN events e ON e.id = k.event_id WHERE c.author_id = ? AND c.deleted_at IS NULL ORDER BY c.created_at", user.id),
      all("SELECT e.name AS event, b.body, b.audience, b.sent_at FROM broadcasts b JOIN events e ON e.id = b.event_id WHERE b.sent_by = ? AND b.deleted_at IS NULL ORDER BY b.sent_at", user.id),
      all("SELECT e.name AS event, a.approved_at FROM event_approvers a JOIN events e ON e.id = a.event_id WHERE a.user_id = ? AND a.approved_at IS NOT NULL", user.id),
      all("SELECT created_at AS signed_in_at, last_seen_at, user_agent FROM sessions WHERE user_id = ?", user.id),
      all("SELECT platform, created_at AS added_at, last_seen_at FROM device_tokens WHERE user_id = ?", user.id),
      all("SELECT t.name AS team, s.plan_id AS plan, s.billing_cycle FROM subscriptions s JOIN teams t ON t.id = s.team_id WHERE lower(s.payer_email) = lower(?)", user.email),
    ]);
    const requestId = newId();
    await db
      .prepare("INSERT INTO data_requests (id, kind, user_id, email_at_request, asked_via, status, created_by, completed_by, completed_at) VALUES (?, 'export', ?, ?, ?, 'done', ?, ?, ?)")
      .bind(requestId, user.id, user.email, c.req.valid("json").askedVia, staff.id, staff.id, nowIso())
      .run();
    await staffAudit(c, { staffUserId: staff.id, action: "user.data_exported", subjectType: "user", subjectId: user.id, reason: c.req.valid("json").askedVia });
    return c.json({
      requestId,
      data: {
        exportedAt: nowIso(),
        about: "Everything Qrono holds about you, under the Nigeria Data Protection Act. Card details are held by Paystack, not Qrono.",
        account: { firstName: user.first_name, lastName: user.last_name, email: user.email, phone: user.phone, emailVerifiedAt: user.email_verified_at, createdAt: user.created_at },
        teams,
        partsInPrograms: parts,
        comments,
        broadcastsSent: broadcasts,
        programsApproved: approvals,
        signIns,
        phonesForNotifications: devices,
        billingContactFor: billing,
      },
    });
  })

  /**
   * Deletes a person's account the same way they can themselves (accountDeletion.ts). If they're
   * the last Admin of a team with other people, it waits until they hand over.
   */
  .post("/users/:id/delete", json(z.object({ askedVia: askedViaField, confirmEmail: z.string().trim().toLowerCase() })), async (c) => {
    const staff = requireStaff(c, "owner");
    const { askedVia, confirmEmail } = c.req.valid("json");
    const db = c.env.DB;
    const user = await db.prepare("SELECT id, email, deleted_at FROM users WHERE id = ?").bind(c.req.param("id")).first<{ id: string; email: string; deleted_at: string | null }>();
    if (!user) fail(404, "No person with that ID.");
    if (user.deleted_at) fail(409, "This account is already deleted.");
    if (confirmEmail !== user.email.toLowerCase()) fail(400, "Type their email to confirm.", { fields: { confirmEmail: "Doesn't match their email." } });
    const waiting = await db.prepare("SELECT id FROM data_requests WHERE user_id = ? AND kind = 'deletion' AND status = 'waiting'").bind(user.id).first<{ id: string }>();
    const blockers = await deletionBlockers(db, user.id);
    if (blockers.length) {
      const note = `Last Admin of ${blockers.map((b) => b.teamName).join(", ")}: they need to make someone else an Admin first.`;
      const requestId = waiting?.id ?? newId();
      if (waiting) await db.prepare("UPDATE data_requests SET note = ? WHERE id = ?").bind(note, requestId).run();
      else
        await db
          .prepare("INSERT INTO data_requests (id, kind, user_id, email_at_request, asked_via, status, note, created_by) VALUES (?, 'deletion', ?, ?, ?, 'waiting', ?, ?)")
          .bind(requestId, user.id, user.email, askedVia, note, staff.id)
          .run();
      await staffAudit(c, { staffUserId: staff.id, action: "user.deletion_waiting", subjectType: "user", subjectId: user.id, reason: askedVia, after: { blockers } });
      return c.json({ error: note, code: "handover_needed", blockers, requestId }, 409);
    }
    const now = nowIso();
    const { teamsDeleted } = await deleteAccount(db, user.id, now);
    if (waiting) await db.prepare("UPDATE data_requests SET status = 'done', completed_by = ?, completed_at = ? WHERE id = ?").bind(staff.id, now, waiting.id).run();
    else
      await db
        .prepare("INSERT INTO data_requests (id, kind, user_id, email_at_request, asked_via, status, created_by, completed_by, completed_at) VALUES (?, 'deletion', ?, ?, ?, 'done', ?, ?, ?)")
        .bind(newId(), user.id, user.email, askedVia, staff.id, staff.id, now)
        .run();
    await staffAudit(c, { staffUserId: staff.id, action: "user.deleted", subjectType: "user", subjectId: user.id, reason: askedVia, after: { teamsDeleted } });
    return c.json({ deleted: true, teamsDeleted });
  })

  .post("/data-requests/:id/cancel", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "owner");
    const res = await c.env.DB.prepare("UPDATE data_requests SET status = 'cancelled', note = ?, completed_by = ?, completed_at = ? WHERE id = ? AND status = 'waiting' RETURNING user_id")
      .bind(c.req.valid("json").reason, staff.id, nowIso(), c.req.param("id"))
      .first<{ user_id: string }>();
    if (!res) fail(404, "No waiting request with that ID.");
    await staffAudit(c, { staffUserId: staff.id, action: "data_request.cancelled", subjectType: "user", subjectId: res.user_id, reason: c.req.valid("json").reason });
    return c.json({ cancelled: true });
  });
