import { Hono, type Context } from "hono";
import { z } from "zod";
import { RULES, minutesFrom, useAllowance } from "../../auth/limits";
import { inBackground } from "../../auth/session";
import { addPeriod } from "../../billing/state";
import type { AppEnv } from "../../env";
import { recomputeTeam } from "../../crm/commission";
import { fail } from "../../errors";
import { newId, nowIso } from "../../ids";
import { sendEmail } from "../../mail";
import { claimToApproveEmail } from "../../crm/emails";
import { CLAIM_DAYS, PROSPECT_COLUMNS, PROSPECT_JOINS, loadProspect, prospectJson, type ProspectRow } from "../../crm/pipeline";
import { me, requireSales, type CrmEnv, type SalesUser } from "../../crm/session";
import { audit } from "../../crm/tokens";
import { emailField, json } from "../../validation";

const DAY = 24 * 60 * 60 * 1000;
/** PRD §11.2 (decided 7 Dec 2026): a trial can be extended by at most 7 days at a time. */
export const MAX_EXTENSION_DAYS = 7;
const crmOrigin = (c: Context<CrmEnv>) => c.env.CRM_ORIGIN ?? c.env.APP_ORIGIN;
const note = z.string().trim().max(500, { error: "Use at most 500 characters." }).optional().transform((v) => v || null);

interface ClaimRow {
  id: string;
  team_id: string;
  sales_user_id: string;
  status: "pending" | "approved" | "rejected";
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  team_name: string;
  team_created_at: string;
  contact_email: string;
  claimant_first: string;
  claimant_last: string;
  claimant_reports_to: string | null;
  decider_name: string | null;
}

const CLAIM_SELECT = `
  SELECT cl.*, t.name AS team_name, t.created_at AS team_created_at, u.email AS contact_email,
         s.first_name AS claimant_first, s.last_name AS claimant_last, s.reports_to_id AS claimant_reports_to,
         d.first_name || ' ' || d.last_name AS decider_name
    FROM claims cl
    JOIN teams t ON t.id = cl.team_id
    JOIN users u ON u.id = t.created_by
    JOIN sales_users s ON s.id = cl.sales_user_id
    LEFT JOIN sales_users d ON d.id = cl.decided_by`;

/** Who decides someone's claims: their City Lead, or the Head of Sales. The Head of Sales's own are approved automatically. */
const canDecide = (s: SalesUser, claim: ClaimRow) =>
  claim.sales_user_id !== s.id && (s.role === "head_of_sales" || claim.claimant_reports_to === s.id);

/**
 * What the decider sees to help them decide (PRD §12.5): the claimant's own leads that look like
 * this church (same contact email, or a similar name), with their visits.
 */
async function evidence(db: D1Database, claim: ClaimRow) {
  const words = claim.team_name.toLowerCase().split(/\s+/).filter((w) => w.length > 3 && !["church", "chapel", "ministry", "ministries", "assembly", "international"].includes(w));
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.created_at,
              (SELECT COUNT(*) FROM activities a WHERE a.prospect_id = p.id AND a.type IN ('visit', 'call')) AS contacts,
              (SELECT MIN(a.occurred_at) FROM activities a WHERE a.prospect_id = p.id AND a.type = 'visit') AS first_visit
         FROM prospects p
        WHERE p.created_by = ? AND p.team_id IS NULL
          AND (p.contact_email = ? ${words.map(() => "OR lower(p.name) LIKE ?").join(" ")})
        LIMIT 10`,
    )
    .bind(claim.sales_user_id, claim.contact_email, ...words.map((w) => `%${w}%`))
    .all<{ id: string; name: string; created_at: string; contacts: number; first_visit: string | null }>();
  return results.map((r) => ({ prospectId: r.id, name: r.name, addedAt: r.created_at, visitsAndCalls: r.contacts, firstVisit: r.first_visit }));
}

function claimJson(c: ClaimRow, now = Date.now()) {
  return {
    id: c.id,
    status: c.status,
    team: { id: c.team_id, name: c.team_name, signedUpAt: c.team_created_at, email: c.contact_email },
    claimant: { id: c.sales_user_id, name: `${c.claimant_first} ${c.claimant_last}`.trim() },
    createdAt: c.created_at,
    ageDays: Math.floor((now - Date.parse(c.created_at)) / DAY),
    decidedBy: c.decided_by ? { id: c.decided_by, name: c.decider_name?.trim() } : null,
    decidedAt: c.decided_at,
    note: c.decision_note,
  };
}

/** Credits the team to `salesUserId` from now on and for its payments inside the 12-month window. */
async function creditTeam(db: D1Database, teamId: string, salesUserId: string, method: "claim" | "code" | "fsa_started" | "enterprise") {
  const sub = await db.prepare("SELECT first_paid_at FROM subscriptions WHERE team_id = ?").bind(teamId).first<{ first_paid_at: string | null }>();
  const windowEnd = sub?.first_paid_at ? new Date(addPeriod(Date.parse(sub.first_paid_at), "annual")).toISOString() : null;
  const existing = await db.prepare("SELECT id FROM attributions WHERE team_id = ?").bind(teamId).first<{ id: string }>();
  await db.batch([
    existing
      ? db.prepare("UPDATE attributions SET sales_user_id = ?, window_ends_at = COALESCE(window_ends_at, ?) WHERE id = ?").bind(salesUserId, windowEnd, existing.id)
      : db.prepare("INSERT INTO attributions (id, team_id, sales_user_id, method, window_ends_at) VALUES (?, ?, ?, ?, ?)").bind(newId(), teamId, salesUserId, method, windowEnd),
    // Payments already made are credited too, if they fell inside the window (PRD §12.5).
    db
      .prepare("UPDATE payments SET credited_to = ? WHERE team_id = ? AND status = 'succeeded' AND (? IS NULL OR paid_at < ?)")
      .bind(salesUserId, teamId, windowEnd, windowEnd),
  ]);
  // Commission on its payments follows the new credit, except in months already paid out.
  await recomputeTeam(db, teamId);
}

async function approve(c: Context<CrmEnv>, claim: ClaimRow, decider: SalesUser | null, decisionNote: string | null) {
  const db = c.env.DB;
  const credited = await db.prepare("SELECT 1 FROM attributions WHERE team_id = ?").bind(claim.team_id).first();
  if (credited) fail(409, "This church is already credited to someone.", { code: "already_credited" });
  await db
    .prepare("UPDATE claims SET status = 'approved', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?")
    .bind(decider?.id ?? claim.sales_user_id, nowIso(), decisionNote ?? (decider ? null : "Approved automatically (Head of Sales)"), claim.id)
    .run();
  await creditTeam(db, claim.team_id, claim.sales_user_id, "claim");

  // The church's prospect becomes the claimant's. A lead they'd logged for it (same contact email)
  // is folded in, so its visits and notes stay together.
  const prospect = await db.prepare("SELECT id FROM prospects WHERE team_id = ?").bind(claim.team_id).first<{ id: string }>();
  const prospectId = prospect?.id ?? newId();
  if (!prospect) {
    await db.prepare("INSERT INTO prospects (id, name, team_id, source, owner_id) VALUES (?, ?, ?, 'self_signup', ?)").bind(prospectId, claim.team_name, claim.team_id, claim.sales_user_id).run();
  }
  const { results: leads } = await db
    .prepare("SELECT id FROM prospects WHERE created_by = ? AND team_id IS NULL AND contact_email = ?")
    .bind(claim.sales_user_id, claim.contact_email)
    .all<{ id: string }>();
  const by = decider ? `${decider.firstName} ${decider.lastName}`.trim() : "automatically";
  await db.batch([
    db.prepare("UPDATE prospects SET owner_id = ?, updated_at = ? WHERE id = ?").bind(claim.sales_user_id, nowIso(), prospectId),
    ...leads.flatMap((l) => [
      db.prepare("UPDATE activities SET prospect_id = ? WHERE prospect_id = ?").bind(prospectId, l.id),
      db.prepare("DELETE FROM prospects WHERE id = ?").bind(l.id),
    ]),
    db
      .prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)")
      .bind(newId(), prospectId, decider?.id ?? claim.sales_user_id, `Claim by ${claim.claimant_first} ${claim.claimant_last} approved ${decider ? `by ${by}` : by}`.trim(), nowIso()),
  ]);
  await audit(db, decider?.id ?? claim.sales_user_id, "claim_approved", "team", claim.team_id, { claimId: claim.id, creditedTo: claim.sales_user_id });
}

async function loadClaim(db: D1Database, id: string): Promise<ClaimRow> {
  const row = await db.prepare(`${CLAIM_SELECT} WHERE cl.id = ?`).bind(id).first<ClaimRow>();
  if (!row) fail(404, "Claim not found.");
  return row;
}

/** Claims, the unassigned pool, changing credit, and extending trials (PRD §12.5, §12.6, CRM015, CRM017). */
export const crmClaims = new Hono<CrmEnv>()
  .use(requireSales)

  /**
   * CRM009: claim a church that signed up without your code, by its exact primary email, within
   * 30 days of sign-up. Nothing about any team is shown unless the email matches one.
   */
  .post("/claims", json(z.object({ email: emailField })), async (c) => {
    const s = me(c);
    const db = c.env.DB;
    const blocked = await useAllowance(db, `crm-claim:${s.id}`, RULES.claimPerAgent);
    if (blocked) fail(429, `You've tried a lot of emails. Please wait ${minutesFrom(Date.now(), blocked)}.`, { code: "rate_limited" });
    const { email } = c.req.valid("json");
    const team = await db
      .prepare(
        `SELECT t.id, t.name FROM teams t JOIN users u ON u.id = t.created_by
          WHERE u.email = ? AND t.created_via = 'self_signup' AND t.created_at > ?
            AND NOT EXISTS (SELECT 1 FROM attributions a WHERE a.team_id = t.id)
          ORDER BY t.created_at DESC LIMIT 1`,
      )
      .bind(email, new Date(Date.now() - CLAIM_DAYS * DAY).toISOString())
      .first<{ id: string; name: string }>();
    if (!team) {
      fail(404, "No church that can be claimed signed up with that email. It must be the exact email they used, within the last 30 days, and not already credited to someone.", { code: "nothing_to_claim" });
    }
    const live = await db.prepare("SELECT sales_user_id FROM claims WHERE team_id = ? AND status = 'pending'").bind(team.id).first<{ sales_user_id: string }>();
    if (live) fail(409, live.sales_user_id === s.id ? "You've already claimed this church. It's waiting for approval." : "Someone else has already claimed this church, and it's waiting for a decision.", { code: "already_claimed" });

    const id = newId();
    try {
      await db.prepare("INSERT INTO claims (id, team_id, sales_user_id) VALUES (?, ?, ?)").bind(id, team.id, s.id).run();
    } catch (err) {
      if (String(err).includes("UNIQUE")) fail(409, "Someone else has just claimed this church.", { code: "already_claimed" });
      throw err;
    }
    await audit(db, s.id, "claim_made", "team", team.id, { claimId: id });
    const claim = await loadClaim(db, id);

    if (s.role === "head_of_sales") {
      await approve(c, claim, null, null);
    } else if (s.reportsToId) {
      const approver = await db.prepare("SELECT first_name, email FROM sales_users WHERE id = ? AND status = 'active'").bind(s.reportsToId).first<{ first_name: string; email: string }>();
      if (approver) {
        inBackground(
          c as unknown as Context<AppEnv>,
          sendEmail(c.env, { to: approver.email, ...claimToApproveEmail(approver.first_name, `${s.firstName} ${s.lastName}`.trim(), team.name, `${crmOrigin(c)}/claims`) }),
        );
      }
    }
    return c.json({ claim: claimJson(await loadClaim(db, id)) }, 201);
  })

  /** My claims, and (for City Leads and the Head of Sales) the ones waiting for my decision. */
  .get("/claims", async (c) => {
    const s = me(c);
    const db = c.env.DB;
    const { results: mine } = await db.prepare(`${CLAIM_SELECT} WHERE cl.sales_user_id = ? ORDER BY cl.created_at DESC LIMIT 100`).bind(s.id).all<ClaimRow>();
    let toDecide: ClaimRow[] = [];
    if (s.role !== "fsa") {
      const where = s.role === "head_of_sales" ? "cl.sales_user_id <> ?" : "s.reports_to_id = ?";
      toDecide = (await db.prepare(`${CLAIM_SELECT} WHERE cl.status = 'pending' AND ${where} ORDER BY cl.created_at`).bind(s.id).all<ClaimRow>()).results;
    }
    const now = Date.now();
    return c.json({
      mine: mine.map((r) => claimJson(r, now)),
      toDecide: await Promise.all(toDecide.map(async (r) => ({ ...claimJson(r, now), evidence: await evidence(db, r) }))),
    });
  })

  .post("/claims/:id/approve", json(z.object({ note }).optional()), async (c) => {
    const s = me(c);
    const claim = await loadClaim(c.env.DB, c.req.param("id"));
    if (!canDecide(s, claim)) fail(403, "Only the agent's City Lead or the Head of Sales can decide this claim.");
    if (claim.status !== "pending") fail(409, "This claim has already been decided.");
    await approve(c, claim, s, c.req.valid("json")?.note ?? null);
    return c.json({ claim: claimJson(await loadClaim(c.env.DB, claim.id)) });
  })

  /** A rejected claim frees the church to be claimed again (within its 30 days). */
  .post("/claims/:id/reject", json(z.object({ note: z.string().trim().min(3, { error: "Say briefly why." }).max(500) })), async (c) => {
    const s = me(c);
    const claim = await loadClaim(c.env.DB, c.req.param("id"));
    if (!canDecide(s, claim)) fail(403, "Only the agent's City Lead or the Head of Sales can decide this claim.");
    if (claim.status !== "pending") fail(409, "This claim has already been decided.");
    await c.env.DB.prepare("UPDATE claims SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").bind(s.id, nowIso(), c.req.valid("json").note, claim.id).run();
    await audit(c.env.DB, s.id, "claim_rejected", "team", claim.team_id, { claimId: claim.id });
    return c.json({ claim: claimJson(await loadClaim(c.env.DB, claim.id)) });
  })

  /** PRD §12.6: sign-ups nobody is working on. City Leads see those in their cities; the Head of Sales sees all. */
  .get("/pool", async (c) => {
    const s = me(c);
    if (s.role === "fsa") fail(403, "Only City Leads and the Head of Sales can see the unassigned pool.");
    const where = s.role === "head_of_sales" ? "p.owner_id IS NULL" : "p.owner_id IS NULL AND p.city_id IN (SELECT id FROM cities WHERE city_lead_id = ?)";
    const { results } = await c.env.DB.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS} WHERE ${where} ORDER BY p.created_at DESC LIMIT 500`)
      .bind(...(s.role === "head_of_sales" ? [] : [s.id]))
      .all<ProspectRow>();
    const now = Date.now();
    return c.json({ prospects: results.map((r) => prospectJson(r, now)) });
  })

  /**
   * CRM014: give a prospect to an agent to work on. For a church that's already signed up this is
   * for follow-up only: credit still comes only through an approved claim.
   */
  .post("/prospects/:id/assign", json(z.object({ ownerId: z.string().min(1, { error: "Choose who'll work on it." }) })), async (c) => {
    const s = me(c);
    if (s.role === "fsa") fail(403, "Only City Leads and the Head of Sales can assign prospects.");
    const row = await loadProspect(c, c.req.param("id"), s);
    const { ownerId } = c.req.valid("json");
    const owner = await c.env.DB.prepare("SELECT id, first_name, last_name, reports_to_id, status FROM sales_users WHERE id = ?").bind(ownerId).first<{ id: string; first_name: string; last_name: string; reports_to_id: string | null; status: string }>();
    if (!owner || owner.status !== "active") fail(400, "Choose someone active on the sales team.");
    if (s.role === "city_lead" && owner.id !== s.id && owner.reports_to_id !== s.id) fail(403, "City Leads assign to themselves or their own agents.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE prospects SET owner_id = ?, updated_at = ? WHERE id = ?").bind(owner.id, nowIso(), row.id),
      c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)").bind(
        newId(),
        row.id,
        s.id,
        `Assigned to ${owner.first_name} ${owner.last_name}${row.team_id && !row.credited_to_id ? " for follow-up (credit only through an approved claim)" : ""}`.trim(),
        nowIso(),
      ),
    ]);
    await audit(c.env.DB, s.id, "prospect_assigned", "prospect", row.id, { to: owner.id, from: row.owner_id });
    return c.json({ prospect: prospectJson(await loadProspect(c, row.id, s)) });
  })

  /** CRM017 (Head of Sales): credit a team to someone else, with a reason. Payments in the 12-month window move with it. */
  .post("/prospects/:id/credit", json(z.object({ salesUserId: z.string().min(1), reason: z.string().trim().min(3, { error: "Say briefly why." }).max(500) })), async (c) => {
    const s = me(c);
    if (s.role !== "head_of_sales") fail(403, "Only the Head of Sales can change who's credited.");
    const row = await loadProspect(c, c.req.param("id"), s);
    if (!row.team_id) fail(409, "Only churches on Qrono are credited. Assign the lead instead.");
    const { salesUserId, reason } = c.req.valid("json");
    const to = await c.env.DB.prepare("SELECT id, first_name, last_name FROM sales_users WHERE id = ?").bind(salesUserId).first<{ id: string; first_name: string; last_name: string }>();
    if (!to) fail(400, "Choose someone on the sales team.");
    await creditTeam(c.env.DB, row.team_id, to.id, "claim");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE prospects SET owner_id = ?, updated_at = ? WHERE id = ?").bind(to.id, nowIso(), row.id),
      c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)").bind(
        newId(),
        row.id,
        s.id,
        `Credit moved to ${to.first_name} ${to.last_name}: ${reason}`,
        nowIso(),
      ),
    ]);
    await audit(c.env.DB, s.id, "attribution_changed", "team", row.team_id, { from: row.credited_to_id, to: to.id, reason });
    return c.json({ prospect: prospectJson(await loadProspect(c, row.id, s)) });
  })

  /** CRM015: more trial time for a promising church, up to 7 days at a time. City Leads (their team's) and the Head of Sales. */
  .post(
    "/prospects/:id/extend-trial",
    json(z.object({ days: z.number().int().min(1).max(MAX_EXTENSION_DAYS, { error: `At most ${MAX_EXTENSION_DAYS} days at a time.` }), reason: z.string().trim().min(3, { error: "Say briefly why." }).max(500) })),
    async (c) => {
      const s = me(c);
      if (s.role === "fsa") fail(403, "Ask your City Lead to extend the trial.");
      const row = await loadProspect(c, c.req.param("id"), s);
      if (!row.team_id || !row.sub_id) fail(409, "This church doesn't have a Qrono trial.");
      if (row.sub_first_paid_at) fail(409, "This church has already paid, so there's no trial to extend.");
      const { days, reason } = c.req.valid("json");
      const end = new Date(Math.max(Date.now(), Date.parse(row.sub_trial_ends_at!)) + days * DAY).toISOString();
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE subscriptions SET status = 'trialing', trial_ends_at = ?, trial_extended_by = ?, trial_extended_at = ?, updated_at = ? WHERE id = ?").bind(end, s.id, nowIso(), nowIso(), row.sub_id),
        c.env.DB.prepare("INSERT INTO activities (id, prospect_id, author_id, type, body, occurred_at) VALUES (?, ?, ?, 'system', ?, ?)").bind(
          newId(),
          row.id,
          s.id,
          `Trial extended by ${days} day${days === 1 ? "" : "s"}: ${reason}`,
          nowIso(),
        ),
      ]);
      await audit(c.env.DB, s.id, "trial_extended", "team", row.team_id, { days, reason, trialEndsAt: end });
      return c.json({ prospect: prospectJson(await loadProspect(c, row.id, s)) });
    },
  );
