import { Hono, type Context } from "hono";
import { z } from "zod";
import { newSecretToken, sha256Hex } from "../auth/crypto";
import { inBackground } from "../auth/session";
import { applyTransaction } from "../billing/payments";
import { PaymentProviderError, paymentsConfigured, verifyByReference } from "../billing/paystack";
import { loadPlan, planInForce, standing, usersCounted, type SubscriptionRow } from "../billing/state";
import { requireStaff, staffAudit, type ConsoleEnv, type StaffRole } from "../console/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId, nowIso } from "../ids";
import { layout, sendEmail, teamInviteEmail } from "../mail";
import { emailField, json, nameField } from "../validation";
import { sendPasswordReset, sendVerification } from "./auth";
import { openAccess, recurring } from "./consoleSupport";
import { liveCommand } from "./live";

const DAY = 24 * 60 * 60 * 1000;
/** Webhook outcomes that need nobody: anything else (unmatched, underpaid, wrong currency, or never processed) needs a look. */
const FINE_OUTCOMES = "('applied', 'duplicate', 'ignored', 'card_renewal_stopped', 'pending', 'not_successful')";
const asApp = (c: Context<ConsoleEnv>) => c as unknown as Context<AppEnv>;
/** Every action that changes something says why (PRD §13.3). */
const reasonField = z.string({ error: "Say why." }).trim().min(3, { error: "Say briefly why." }).max(500);
const like = (q: string) => `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
const name = (r: { first_name: string | null; last_name: string | null }) => `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim();

interface TeamRow {
  id: string;
  name: string;
  organisation_type: string | null;
  city: string | null;
  state: string | null;
  heard_about_us: string | null;
  created_via: string | null;
  created_at: string;
  timezone: string;
  enterprise_account_id: string | null;
}

/** A team's plan and standing, as one line for lists and in full for the Team page. */
async function teamBilling(db: D1Database, teamId: string) {
  const sub = await db.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(teamId).first<SubscriptionRow>();
  if (!sub) return null;
  const plan = await planInForce(db, sub);
  return {
    plan: { id: plan.id, name: plan.name, userLimit: plan.user_limit },
    cycle: sub.billing_cycle,
    status: standing(sub).state,
    readOnlyReason: standing(sub).reason,
    until: standing(sub).until,
    trialEndsAt: sub.trial_ends_at,
    periodEnd: sub.current_period_end,
    paymentMethod: sub.payment_method,
    payerEmail: sub.payer_email,
    firstPaidAt: sub.first_paid_at,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    pendingPlanId: sub.pending_plan_id,
  };
}

async function loadTeamOr404(db: D1Database, id: string) {
  const team = await db.prepare("SELECT * FROM teams WHERE id = ?").bind(id).first<TeamRow>();
  if (!team) fail(404, "No team with that ID.");
  return team;
}

async function loadUserOr404(db: D1Database, id: string) {
  const user = await db
    .prepare("SELECT id, first_name, last_name, email, email_verified_at, phone, created_at, deleted_at FROM users WHERE id = ?")
    .bind(id)
    .first<{ id: string; first_name: string; last_name: string; email: string; email_verified_at: string | null; phone: string | null; created_at: string; deleted_at: string | null }>();
  if (!user) fail(404, "No person with that ID.");
  return user;
}

/** The Console's pages and actions (PRD §13.5). Every view and action is recorded. */
export const consoleData = new Hono<ConsoleEnv>()
  // ── Search ──
  .get("/search", async (c) => {
    const staff = requireStaff(c);
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    if (q.length < 2) return c.json({ teams: [], users: [], events: [], payments: [] });
    const db = c.env.DB;
    const pat = like(q);
    const [teams, users, events, payments] = await Promise.all([
      db
        .prepare(
          `SELECT t.id, t.name, t.city, t.created_at FROM teams t WHERE t.name LIKE ? ESCAPE '\\' OR t.id = ? ORDER BY t.created_at DESC LIMIT 8`,
        )
        .bind(pat, q)
        .all<{ id: string; name: string; city: string | null; created_at: string }>(),
      db
        .prepare(
          `SELECT id, first_name, last_name, email, created_at, deleted_at FROM users
            WHERE email LIKE ? ESCAPE '\\' OR (first_name || ' ' || last_name) LIKE ? ESCAPE '\\' OR id = ?
            ORDER BY created_at DESC LIMIT 8`,
        )
        .bind(pat, pat, q)
        .all<{ id: string; first_name: string; last_name: string; email: string; created_at: string; deleted_at: string | null }>(),
      db
        .prepare(
          `SELECT e.id, e.name, e.status, e.start_at, e.team_id, t.name AS team_name FROM events e JOIN teams t ON t.id = e.team_id
            WHERE e.name LIKE ? ESCAPE '\\' OR e.id = ? ORDER BY e.start_at DESC LIMIT 8`,
        )
        .bind(pat, q)
        .all<{ id: string; name: string; status: string; start_at: string; team_id: string; team_name: string }>(),
      db
        .prepare(
          `SELECT p.id, p.amount_kobo, p.paid_at, p.tx_ref, p.provider_transaction_id, p.team_id, t.name AS team_name, ea.name AS enterprise_name
             FROM payments p LEFT JOIN teams t ON t.id = p.team_id LEFT JOIN enterprise_accounts ea ON ea.id = p.enterprise_account_id
            WHERE p.id = ? OR p.tx_ref = ? OR p.provider_transaction_id = ? OR p.provider_transaction_id = ?
            ORDER BY p.paid_at DESC LIMIT 8`,
        )
        .bind(q, q, q, `paystack:${q}`)
        .all<{ id: string; amount_kobo: number; paid_at: string; tx_ref: string | null; provider_transaction_id: string | null; team_id: string | null; team_name: string | null; enterprise_name: string | null }>(),
    ]);
    // A webhook or checkout reference that never became a payment still finds its team.
    const checkout = payments.results.length
      ? null
      : await db
          .prepare("SELECT bc.tx_ref, bc.team_id, bc.amount_kobo, bc.status, bc.created_at, t.name AS team_name FROM billing_checkouts bc JOIN teams t ON t.id = bc.team_id WHERE bc.tx_ref = ?")
          .bind(q)
          .first<{ tx_ref: string; team_id: string; amount_kobo: number; status: string; created_at: string; team_name: string }>();
    await staffAudit(c, { staffUserId: staff.id, action: "search", after: { q } });
    return c.json({
      teams: teams.results.map((t) => ({ id: t.id, name: t.name, city: t.city, createdAt: t.created_at })),
      users: users.results.map((u) => ({ id: u.id, name: name(u), email: u.email, createdAt: u.created_at, deleted: Boolean(u.deleted_at) })),
      events: events.results.map((e) => ({ id: e.id, name: e.name, status: e.status, startAt: e.start_at, team: { id: e.team_id, name: e.team_name } })),
      payments: [
        ...payments.results.map((p) => ({
          id: p.id,
          amountKobo: p.amount_kobo,
          paidAt: p.paid_at,
          reference: p.tx_ref ?? p.provider_transaction_id,
          team: p.team_id ? { id: p.team_id, name: p.team_name } : null,
          enterprise: p.enterprise_name,
          status: "paid",
        })),
        ...(checkout
          ? [{ id: null, amountKobo: checkout.amount_kobo, paidAt: checkout.created_at, reference: checkout.tx_ref, team: { id: checkout.team_id, name: checkout.team_name }, enterprise: null, status: `checkout ${checkout.status}` }]
          : []),
      ],
    });
  })

  // ── Teams ──
  .get("/teams", async (c) => {
    requireStaff(c);
    const { results } = await c.env.DB.prepare(
      `SELECT t.id, t.name, t.city, t.created_at, s.status, s.plan_id, s.trial_ends_at, s.current_period_end, s.first_paid_at, s.cancel_at_period_end,
              s.billing_cycle, s.payment_method, s.pending_plan_id, s.pending_billing_cycle, s.id AS sub_id,
              (SELECT COUNT(*) FROM team_memberships m WHERE m.team_id = t.id AND m.status = 'active') AS members
         FROM teams t LEFT JOIN subscriptions s ON s.team_id = t.id
        ORDER BY t.created_at DESC LIMIT 100`,
    ).all<Record<string, unknown> & { id: string; name: string; city: string | null; created_at: string; members: number; plan_id: string | null }>();
    return c.json({
      teams: results.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        createdAt: r.created_at,
        members: r.members,
        plan: r.plan_id,
        status: r.sub_id ? standing(r as unknown as SubscriptionRow).state : null,
      })),
    });
  })

  .get("/teams/:id", async (c) => {
    const staff = requireStaff(c);
    const db = c.env.DB;
    const team = await loadTeamOr404(db, c.req.param("id"));
    const [billing, used, members, invites, eventCounts, events, payments, notices, attribution, history, access] = await Promise.all([
      teamBilling(db, team.id),
      usersCounted(db, team.id),
      db
        .prepare(
          `SELECT u.id, u.first_name, u.last_name, u.email, m.role, m.status, m.created_at,
                  (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen
             FROM team_memberships m JOIN users u ON u.id = m.user_id
            WHERE m.team_id = ? AND m.status != 'removed' ORDER BY m.status, m.role, u.first_name`,
        )
        .bind(team.id)
        .all<{ id: string; first_name: string; last_name: string; email: string; role: string; status: string; created_at: string; last_seen: string | null }>(),
      db
        .prepare("SELECT id, recipient, role, created_at, expires_at FROM team_invites WHERE team_id = ? AND status = 'pending' AND channel = 'email' ORDER BY created_at DESC")
        .bind(team.id)
        .all<{ id: string; recipient: string; role: string; created_at: string; expires_at: string }>(),
      db.prepare("SELECT status, COUNT(*) AS n FROM events WHERE team_id = ? GROUP BY status").bind(team.id).all<{ status: string; n: number }>(),
      // Names, dates and status only: what's inside needs support access (PRD §13.4).
      db
        .prepare("SELECT id, name, status, start_at, end_at FROM events WHERE team_id = ? ORDER BY start_at DESC LIMIT 12")
        .bind(team.id)
        .all<{ id: string; name: string; status: string; start_at: string; end_at: string }>(),
      db
        .prepare("SELECT id, amount_kobo, fee_kobo, kind, billing_cycle, plan_id, paid_at, tx_ref, refunded_at FROM payments WHERE team_id = ? ORDER BY paid_at DESC LIMIT 24")
        .bind(team.id)
        .all<{ id: string; amount_kobo: number; fee_kobo: number; kind: string; billing_cycle: string; plan_id: string; paid_at: string; tx_ref: string | null; refunded_at: string | null }>(),
      db
        .prepare("SELECT bn.kind, bn.sent_at FROM billing_notices bn JOIN subscriptions s ON s.id = bn.subscription_id WHERE s.team_id = ? ORDER BY bn.sent_at DESC LIMIT 12")
        .bind(team.id)
        .all<{ kind: string; sent_at: string }>(),
      db
        .prepare(
          `SELECT a.method, a.attributed_at, su.first_name, su.last_name, su.agent_code, lead.first_name AS lead_first, lead.last_name AS lead_last
             FROM attributions a JOIN sales_users su ON su.id = a.sales_user_id LEFT JOIN sales_users lead ON lead.id = su.reports_to_id
            WHERE a.team_id = ?`,
        )
        .bind(team.id)
        .first<{ method: string; attributed_at: string; first_name: string; last_name: string; agent_code: string; lead_first: string | null; lead_last: string | null }>(),
      db
        .prepare(
          `SELECT a.action, a.reason, a.after, a.created_at, s.first_name || ' ' || s.last_name AS staff_name
             FROM staff_audit_log a LEFT JOIN staff_users s ON s.id = a.staff_user_id
            WHERE a.subject_type = 'team' AND a.subject_id = ? ORDER BY a.created_at DESC LIMIT 20`,
        )
        .bind(team.id)
        .all<{ action: string; reason: string | null; after: string | null; created_at: string; staff_name: string | null }>(),
      openAccess(db, team.id),
    ]);
    await staffAudit(c, { staffUserId: staff.id, action: "team.view", subjectType: "team", subjectId: team.id });
    return c.json({
      team: {
        id: team.id,
        name: team.name,
        type: team.organisation_type,
        city: team.city,
        state: team.state,
        heardAbout: team.heard_about_us,
        createdVia: team.created_via,
        createdAt: team.created_at,
        timezone: team.timezone,
        enterprise: Boolean(team.enterprise_account_id),
      },
      billing,
      peopleUsed: used,
      members: members.results.map((m) => ({ id: m.id, name: name(m), email: m.email, role: m.role, status: m.status, joinedAt: m.created_at, lastSeenAt: m.last_seen })),
      invites: invites.results.map((i) => ({ id: i.id, email: i.recipient, role: i.role, sentAt: i.created_at, expiresAt: i.expires_at })),
      eventCounts: Object.fromEntries(eventCounts.results.map((r) => [r.status, r.n])),
      events: events.results.map((e) => ({ id: e.id, name: e.name, status: e.status, startAt: e.start_at, endAt: e.end_at })),
      payments: payments.results.map((p) => ({
        id: p.id,
        amountKobo: p.amount_kobo,
        feeKobo: p.fee_kobo,
        kind: p.kind,
        cycle: p.billing_cycle,
        plan: p.plan_id,
        paidAt: p.paid_at,
        reference: p.tx_ref,
        refundedAt: p.refunded_at,
      })),
      billingEmails: notices.results.map((n) => ({ kind: n.kind, sentAt: n.sent_at })),
      salesAgent: attribution
        ? {
            name: `${attribution.first_name} ${attribution.last_name}`,
            agentCode: attribution.agent_code,
            method: attribution.method,
            since: attribution.attributed_at,
            cityLead: attribution.lead_first ? `${attribution.lead_first} ${attribution.lead_last}` : null,
          }
        : null,
      history: history.results.map((h) => ({ action: h.action, reason: h.reason, after: h.after ? JSON.parse(h.after) : null, at: h.created_at, staff: h.staff_name })),
      supportAccess: { open: access, mine: access.find((a) => a.staffUserId === staff.id) ?? null },
    });
  })

  /** More time: a trial (if they've never paid) or the paid period. */
  .post("/teams/:id/extend", json(z.object({ days: z.number().int().min(1).max(92, { error: "At most 92 days at a time." }), reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "billing");
    const { days, reason } = c.req.valid("json");
    const team = await loadTeamOr404(c.env.DB, c.req.param("id"));
    const sub = await c.env.DB.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(team.id).first<SubscriptionRow>();
    if (!sub) fail(409, "This team has no subscription.");
    const now = Date.now();
    let after: Record<string, string>;
    if (!sub.first_paid_at) {
      const end = new Date(Math.max(now, Date.parse(sub.trial_ends_at)) + days * DAY).toISOString();
      await c.env.DB.prepare("UPDATE subscriptions SET status = 'trialing', trial_ends_at = ?, trial_extended_at = ?, updated_at = ? WHERE id = ?")
        .bind(end, nowIso(), nowIso(), sub.id)
        .run();
      after = { trialEndsAt: end };
    } else {
      const from = sub.current_period_end ? Date.parse(sub.current_period_end) : now;
      const end = new Date(Math.max(from, now) + days * DAY).toISOString();
      await c.env.DB.prepare("UPDATE subscriptions SET status = 'active', current_period_end = ?, updated_at = ? WHERE id = ?").bind(end, nowIso(), sub.id).run();
      after = { periodEnd: end };
    }
    await staffAudit(c, {
      staffUserId: staff.id,
      action: sub.first_paid_at ? "team.period_extended" : "team.trial_extended",
      subjectType: "team",
      subjectId: team.id,
      reason,
      before: sub.first_paid_at ? { periodEnd: sub.current_period_end } : { trialEndsAt: sub.trial_ends_at },
      after: { ...after, days },
    });
    return c.json({ billing: await teamBilling(c.env.DB, team.id) });
  })

  /** A plan for free, for a set time (goodwill, a pilot, a special deal). Renewing after it is paid as normal. */
  .post(
    "/teams/:id/free-plan",
    json(z.object({ plan: z.enum(["starter", "standard"]), days: z.number().int().min(1).max(366, { error: "At most a year." }), reason: reasonField })),
    async (c) => {
      const staff = requireStaff(c, "billing");
      const { plan, days, reason } = c.req.valid("json");
      const team = await loadTeamOr404(c.env.DB, c.req.param("id"));
      const sub = await c.env.DB.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(team.id).first<SubscriptionRow>();
      if (!sub) fail(409, "This team has no subscription.");
      await loadPlan(c.env.DB, plan);
      const now = Date.now();
      const start = new Date(now).toISOString();
      const end = new Date(now + days * DAY).toISOString();
      await c.env.DB.prepare(
        `UPDATE subscriptions SET plan_id = ?, billing_cycle = ?, status = 'active', current_period_start = ?, current_period_end = ?, cancel_at_period_end = 0,
                pending_plan_id = NULL, pending_billing_cycle = NULL, payment_method = COALESCE(CASE WHEN payment_method = 'card_auto' THEN 'pay_link' ELSE payment_method END, 'pay_link'),
                updated_at = ? WHERE id = ?`,
      )
        .bind(plan, days > 31 ? "annual" : "monthly", start, end, nowIso(), sub.id)
        .run();
      await staffAudit(c, {
        staffUserId: staff.id,
        action: "team.free_plan",
        subjectType: "team",
        subjectId: team.id,
        reason,
        before: { plan: sub.plan_id, status: sub.status, periodEnd: sub.current_period_end, trialEndsAt: sub.trial_ends_at },
        after: { plan, days, periodEnd: end },
      });
      return c.json({ billing: await teamBilling(c.env.DB, team.id) });
    },
  )

  /** Sends an email invite again with a fresh link (the old link stops working), e.g. it went to spam. */
  .post("/teams/:id/invites/:inviteId/resend", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "support");
    const db = c.env.DB;
    const invite = await db
      .prepare(
        `SELECT i.id, i.recipient, i.role, i.expires_at, t.name AS team_name, t.invite_expiry_days, u.first_name, u.last_name
           FROM team_invites i JOIN teams t ON t.id = i.team_id LEFT JOIN users u ON u.id = i.created_by
          WHERE i.id = ? AND i.team_id = ? AND i.channel = 'email' AND i.status = 'pending'`,
      )
      .bind(c.req.param("inviteId"), c.req.param("id"))
      .first<{ id: string; recipient: string; role: "admin" | "member" | "approver"; expires_at: string; team_name: string; invite_expiry_days: number; first_name: string | null; last_name: string | null }>();
    if (!invite) fail(404, "No pending email invite with that ID.");
    const token = newSecretToken();
    const expiresAt = new Date(Date.now() + (invite.invite_expiry_days || 7) * DAY).toISOString();
    await db.prepare("UPDATE team_invites SET token_hash = ?, expires_at = ?, updated_at = ? WHERE id = ?").bind(await sha256Hex(token), expiresAt, nowIso(), invite.id).run();
    const from = invite.first_name ? `${invite.first_name} ${invite.last_name ?? ""}`.trim() : "Your team";
    inBackground(asApp(c), sendEmail(c.env, { to: invite.recipient, ...teamInviteEmail(from, invite.team_name, invite.role, `${c.env.APP_ORIGIN}/invite/${token}`) }));
    await staffAudit(c, { staffUserId: staff.id, action: "team.invite_resent", subjectType: "team", subjectId: c.req.param("id"), reason: c.req.valid("json").reason, after: { email: invite.recipient, expiresAt } });
    return c.json({ sent: true, expiresAt });
  })

  // ── People ──
  .get("/users", async (c) => {
    requireStaff(c);
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.created_at, u.email_verified_at, u.deleted_at,
              (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
              (SELECT COUNT(*) FROM team_memberships m WHERE m.user_id = u.id AND m.status = 'active') AS teams
         FROM users u ORDER BY u.created_at DESC LIMIT 100`,
    ).all<{ id: string; first_name: string; last_name: string; email: string; created_at: string; email_verified_at: string | null; deleted_at: string | null; last_seen: string | null; teams: number }>();
    return c.json({
      users: results.map((u) => ({ id: u.id, name: name(u), email: u.email, createdAt: u.created_at, verified: Boolean(u.email_verified_at), deleted: Boolean(u.deleted_at), lastSeenAt: u.last_seen, teams: u.teams })),
    });
  })

  .get("/users/:id", async (c) => {
    const staff = requireStaff(c);
    const db = c.env.DB;
    const user = await loadUserOr404(db, c.req.param("id"));
    const [teams, sessions, devices, history] = await Promise.all([
      db
        .prepare("SELECT t.id, t.name, m.role, m.status FROM team_memberships m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY m.status, t.name")
        .bind(user.id)
        .all<{ id: string; name: string; role: string; status: string }>(),
      db
        .prepare("SELECT created_at, last_seen_at, expires_at, user_agent, client FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC LIMIT 10")
        .bind(user.id, nowIso())
        .all<{ created_at: string; last_seen_at: string | null; expires_at: string; user_agent: string | null; client: string | null }>(),
      db.prepare("SELECT platform, last_seen_at, created_at FROM device_tokens WHERE user_id = ? ORDER BY last_seen_at DESC").bind(user.id).all<{ platform: string; last_seen_at: string; created_at: string }>(),
      db
        .prepare(
          `SELECT a.action, a.reason, a.created_at, s.first_name || ' ' || s.last_name AS staff_name FROM staff_audit_log a LEFT JOIN staff_users s ON s.id = a.staff_user_id
            WHERE a.subject_type = 'user' AND a.subject_id = ? ORDER BY a.created_at DESC LIMIT 20`,
        )
        .bind(user.id)
        .all<{ action: string; reason: string | null; created_at: string; staff_name: string | null }>(),
    ]);
    await staffAudit(c, { staffUserId: staff.id, action: "user.view", subjectType: "user", subjectId: user.id });
    return c.json({
      user: { id: user.id, name: name(user), firstName: user.first_name, email: user.email, phone: user.phone, verified: Boolean(user.email_verified_at), createdAt: user.created_at, deleted: Boolean(user.deleted_at) },
      teams: teams.results,
      sessions: sessions.results.map((s) => ({
        startedAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        expiresAt: s.expires_at,
        device: describeAgent(s.user_agent),
        version: describeClient(s.client),
      })),
      devices: devices.results.map((d) => ({ platform: d.platform, lastSeenAt: d.last_seen_at, addedAt: d.created_at })),
      history: history.results.map((h) => ({ action: h.action, reason: h.reason, at: h.created_at, staff: h.staff_name })),
    });
  })

  .post("/users/:id/password-reset", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "support");
    const user = await loadUserOr404(c.env.DB, c.req.param("id"));
    if (user.deleted_at) fail(409, "This account has been deleted.");
    await sendPasswordReset(asApp(c), { id: user.id, firstName: user.first_name, email: user.email });
    await staffAudit(c, { staffUserId: staff.id, action: "user.password_reset_sent", subjectType: "user", subjectId: user.id, reason: c.req.valid("json").reason });
    return c.json({ sent: true });
  })

  .post("/users/:id/resend-verification", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "support");
    const user = await loadUserOr404(c.env.DB, c.req.param("id"));
    if (user.deleted_at) fail(409, "This account has been deleted.");
    if (user.email_verified_at) fail(409, "This email is already verified.");
    await sendVerification(asApp(c), { id: user.id, firstName: user.first_name, email: user.email });
    await staffAudit(c, { staffUserId: staff.id, action: "user.verification_sent", subjectType: "user", subjectId: user.id, reason: c.req.valid("json").reason });
    return c.json({ sent: true });
  })

  /** Signs them out everywhere (web and app), e.g. a lost phone. */
  .post("/users/:id/revoke-sessions", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "support");
    const user = await loadUserOr404(c.env.DB, c.req.param("id"));
    const res = await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
    await staffAudit(c, {
      staffUserId: staff.id,
      action: "user.sessions_revoked",
      subjectType: "user",
      subjectId: user.id,
      reason: c.req.valid("json").reason,
      after: { sessionsEnded: res.meta.changes },
    });
    return c.json({ sessionsEnded: res.meta.changes });
  })

  // ── Payments ──
  .get("/payments", async (c) => {
    requireStaff(c, "billing");
    const db = c.env.DB;
    const now = Date.now();
    const weekAgo = new Date(now - 7 * DAY).toISOString();
    const [week, pending, webhooks, recent, problems] = await Promise.all([
      db
        .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo), 0) AS total, COALESCE(SUM(fee_kobo), 0) AS fees FROM payments WHERE paid_at >= ? AND refunded_at IS NULL")
        .bind(weekAgo)
        .first<{ n: number; total: number; fees: number }>(),
      db
        .prepare(
          `SELECT bc.tx_ref, bc.amount_kobo, bc.kind, bc.payment_method, bc.created_at, t.id AS team_id, t.name AS team_name
             FROM billing_checkouts bc JOIN teams t ON t.id = bc.team_id
            WHERE bc.status = 'pending' AND bc.created_at < ? AND bc.created_at > ? ORDER BY bc.created_at DESC LIMIT 20`,
        )
        .bind(new Date(now - 15 * 60 * 1000).toISOString(), new Date(now - 3 * DAY).toISOString())
        .all<{ tx_ref: string; amount_kobo: number; kind: string; payment_method: string; created_at: string; team_id: string; team_name: string }>(),
      db
        .prepare("SELECT id, provider, event_type, reference, outcome, received_at FROM payment_events ORDER BY received_at DESC LIMIT 30")
        .all<{ id: string; provider: string; event_type: string; reference: string | null; outcome: string | null; received_at: string }>(),
      db
        .prepare(
          `SELECT p.id, p.amount_kobo, p.fee_kobo, p.kind, p.plan_id, p.billing_cycle, p.paid_at, p.tx_ref, p.refunded_at, t.id AS team_id, t.name AS team_name, ea.name AS enterprise_name
             FROM payments p LEFT JOIN teams t ON t.id = p.team_id LEFT JOIN enterprise_accounts ea ON ea.id = p.enterprise_account_id
            ORDER BY p.paid_at DESC LIMIT 30`,
        )
        .all<{ id: string; amount_kobo: number; fee_kobo: number; kind: string; plan_id: string; billing_cycle: string; paid_at: string; tx_ref: string | null; refunded_at: string | null; team_id: string | null; team_name: string | null; enterprise_name: string | null }>(),
      db
        .prepare(
          `SELECT id, event_type, reference, COALESCE(outcome, 'unprocessed') AS outcome, received_at FROM payment_events
            WHERE received_at > ? AND COALESCE(outcome, 'unprocessed') NOT IN ${FINE_OUTCOMES} ORDER BY received_at DESC LIMIT 20`,
        )
        .bind(new Date(now - 14 * DAY).toISOString())
        .all<{ id: string; event_type: string; reference: string | null; outcome: string | null; received_at: string }>(),
    ]);
    const rec = await recurring(db, now);
    return c.json({
      summary: { weekTotalKobo: week?.total ?? 0, weekCount: week?.n ?? 0, weekFeesKobo: week?.fees ?? 0, monthlyRecurringKobo: rec.monthlyKobo, payingTeams: rec.payingTeams, pastDue: rec.pastDue },
      attention: [
        ...problems.results.map((p) => ({ kind: "webhook" as const, reference: p.reference, outcome: p.outcome, at: p.received_at, eventType: p.event_type })),
        ...pending.results.map((p) => ({ kind: "pending" as const, reference: p.tx_ref, amountKobo: p.amount_kobo, method: p.payment_method, at: p.created_at, team: { id: p.team_id, name: p.team_name } })),
      ],
      payments: recent.results.map((p) => ({
        id: p.id,
        amountKobo: p.amount_kobo,
        feeKobo: p.fee_kobo,
        kind: p.kind,
        plan: p.plan_id,
        cycle: p.billing_cycle,
        paidAt: p.paid_at,
        reference: p.tx_ref,
        refundedAt: p.refunded_at,
        team: p.team_id ? { id: p.team_id, name: p.team_name } : null,
        enterprise: p.enterprise_name,
      })),
      webhooks: webhooks.results.map((w) => ({ id: w.id, provider: w.provider, type: w.event_type, reference: w.reference, outcome: w.outcome, at: w.received_at })),
      configured: paymentsConfigured(c.env),
    });
  })

  /** Asks Paystack about a payment again, and applies it if it went through (e.g. paid, but the team wasn't upgraded). */
  .post("/payments/recheck", json(z.object({ reference: z.string().trim().min(3).max(100), reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "billing");
    const { reference, reason } = c.req.valid("json");
    if (!paymentsConfigured(c.env)) fail(409, "Payments aren't switched on.");
    let outcome: string;
    let teamId: string | undefined;
    try {
      const tx = await verifyByReference(c.env, reference);
      const result = await applyTransaction(c.env, tx);
      outcome = result.outcome;
      teamId = result.teamId;
    } catch (err) {
      if (err instanceof PaymentProviderError) fail(502, `Paystack said: ${err.message.replace(/^Paystack [A-Z]+ \S+ failed /, "")}`);
      throw err;
    }
    await staffAudit(c, { staffUserId: staff.id, action: "payment.rechecked", subjectType: "payment", subjectId: reference, reason, after: { outcome, teamId } });
    return c.json({ outcome, teamId: teamId ?? null });
  })

  // ── Operations ──
  .get("/operations", async (c) => {
    requireStaff(c, "ops");
    const db = c.env.DB;
    const now = Date.now();
    const [stuck, jobs, webhooks] = await Promise.all([
      db
        .prepare(
          `SELECT e.id, e.name, e.start_at, e.end_at, e.team_id, t.name AS team_name,
                  (SELECT MAX(COALESCE(actual_end_at, actual_start_at)) FROM tasks k WHERE k.event_id = e.id) AS last_activity
             FROM events e JOIN teams t ON t.id = e.team_id
            WHERE e.status = 'live' AND e.end_at < ? ORDER BY e.end_at`,
        )
        .bind(new Date(now - 60 * 60 * 1000).toISOString())
        .all<{ id: string; name: string; start_at: string; end_at: string; team_id: string; team_name: string; last_activity: string | null }>(),
      db.prepare("SELECT * FROM job_runs ORDER BY name").all<{ name: string; last_started_at: string | null; last_finished_at: string | null; last_ok: number | null; last_error: string | null; last_result: string | null }>(),
      db
        .prepare(`SELECT COUNT(*) AS n FROM payment_events WHERE received_at > ? AND COALESCE(outcome, 'unprocessed') NOT IN ${FINE_OUTCOMES}`)
        .bind(new Date(now - DAY).toISOString())
        .first<{ n: number }>(),
    ]);
    return c.json({
      stuckEvents: stuck.results.map((e) => ({ id: e.id, name: e.name, startAt: e.start_at, endAt: e.end_at, team: { id: e.team_id, name: e.team_name }, lastActivityAt: e.last_activity })),
      jobs: jobs.results.map((j) => ({
        name: j.name,
        startedAt: j.last_started_at,
        finishedAt: j.last_finished_at,
        ok: j.last_ok === null ? null : Boolean(j.last_ok),
        error: j.last_error,
        result: j.last_result ? JSON.parse(j.last_result) : null,
      })),
      webhookProblemsToday: webhooks?.n ?? 0,
    });
  })

  /** Ends a live event that's still running long after its end (someone forgot to end it). */
  .post("/events/:id/end", json(z.object({ reason: reasonField })), async (c) => {
    const staff = requireStaff(c, "ops");
    const event = await c.env.DB.prepare("SELECT id, team_id, status, name FROM events WHERE id = ?").bind(c.req.param("id")).first<{ id: string; team_id: string; status: string; name: string }>();
    if (!event) fail(404, "No event with that ID.");
    if (event.status !== "live") fail(409, "This event isn't live.");
    const result = await liveCommand(asApp(c), event.id, "end", null);
    if (!result.ok) fail(409, result.error ?? "The event couldn't be ended.");
    await staffAudit(c, { staffUserId: staff.id, action: "event.ended", subjectType: "team", subjectId: event.team_id, reason: c.req.valid("json").reason, after: { eventId: event.id, event: event.name } });
    return c.json({ ended: true });
  })

  // ── Staff (Owners) ──
  .get("/staff", async (c) => {
    requireStaff(c, "owner");
    const { results } = await c.env.DB.prepare(
      "SELECT id, first_name, last_name, email, roles, status, last_sign_in_at, created_at, password_hash IS NOT NULL AS has_password FROM staff_users ORDER BY status, created_at",
    ).all<{ id: string; first_name: string; last_name: string; email: string; roles: string; status: string; last_sign_in_at: string | null; created_at: string; has_password: number }>();
    return c.json({
      staff: results.map((s) => ({
        id: s.id,
        name: name(s),
        email: s.email,
        roles: s.roles.split(",").filter(Boolean),
        status: s.status,
        lastSignInAt: s.last_sign_in_at,
        addedAt: s.created_at,
        invited: !s.has_password,
      })),
    });
  })

  .post(
    "/staff",
    json(z.object({ firstName: nameField("first name"), lastName: nameField("last name"), email: emailField, roles: z.array(z.enum(["owner", "support", "billing", "ops"])).min(1, { error: "Choose at least one role." }) })),
    async (c) => {
      const staff = requireStaff(c, "owner");
      const body = c.req.valid("json");
      const exists = await c.env.DB.prepare("SELECT id, status FROM staff_users WHERE email = ?").bind(body.email).first<{ id: string; status: string }>();
      if (exists) fail(409, exists.status === "removed" ? "This person was removed. Add them back from their row instead." : "There's already a staff account for this email.", { fields: { email: "Already a staff account." } });
      const id = `stf_${newId()}`;
      await c.env.DB.prepare("INSERT INTO staff_users (id, first_name, last_name, email, roles) VALUES (?, ?, ?, ?, ?)")
        .bind(id, body.firstName, body.lastName, body.email, [...new Set(body.roles)].join(","))
        .run();
      await sendStaffWelcome(c, { id, firstName: body.firstName, email: body.email }, staff.firstName);
      await staffAudit(c, { staffUserId: staff.id, action: "staff.added", subjectType: "staff", subjectId: id, after: { email: body.email, roles: body.roles } });
      return c.json({ id }, 201);
    },
  )

  .post(
    "/staff/:id",
    json(z.object({ roles: z.array(z.enum(["owner", "support", "billing", "ops"])).min(1).optional(), status: z.enum(["active", "removed"]).optional(), resendInvite: z.boolean().optional() })),
    async (c) => {
      const staff = requireStaff(c, "owner");
      const body = c.req.valid("json");
      const target = await c.env.DB.prepare("SELECT id, first_name, email, roles, status, password_hash FROM staff_users WHERE id = ?")
        .bind(c.req.param("id"))
        .first<{ id: string; first_name: string; email: string; roles: string; status: string; password_hash: string | null }>();
      if (!target) fail(404, "No staff account with that ID.");
      const roles = body.roles ? [...new Set(body.roles)] : (target.roles.split(",").filter(Boolean) as StaffRole[]);
      const status = body.status ?? target.status;
      // There must always be an active Owner, and you can't remove yourself.
      if (target.id === staff.id && (status !== "active" || !roles.includes("owner"))) fail(409, "You can't remove yourself or your own Owner role. Ask another Owner.");
      const owners = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM staff_users WHERE status = 'active' AND (',' || roles || ',') LIKE '%,owner,%' AND id != ?")
        .bind(target.id)
        .first<{ n: number }>();
      if ((status !== "active" || !roles.includes("owner")) && target.roles.split(",").includes("owner") && !owners?.n) fail(409, "There must always be at least one Owner.");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE staff_users SET roles = ?, status = ?, updated_at = ? WHERE id = ?").bind(roles.join(","), status, nowIso(), target.id),
        ...(status === "removed" ? [c.env.DB.prepare("DELETE FROM staff_sessions WHERE staff_user_id = ?").bind(target.id)] : []),
      ]);
      if (body.resendInvite && status === "active") await sendStaffWelcome(c, { id: target.id, firstName: target.first_name, email: target.email }, staff.firstName);
      await staffAudit(c, {
        staffUserId: staff.id,
        action: status !== target.status ? (status === "removed" ? "staff.removed" : "staff.restored") : body.resendInvite ? "staff.invite_resent" : "staff.roles_changed",
        subjectType: "staff",
        subjectId: target.id,
        before: { roles: target.roles.split(","), status: target.status },
        after: { roles, status },
      });
      return c.json({ ok: true });
    },
  );

/** A new staff member: a link to choose their password (7 days). */
async function sendStaffWelcome(c: Context<ConsoleEnv>, to: { id: string; firstName: string; email: string }, from: string) {
  const token = newSecretToken();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM staff_tokens WHERE staff_user_id = ? AND used_at IS NULL").bind(to.id),
    c.env.DB.prepare("INSERT INTO staff_tokens (id, staff_user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)").bind(
      newId(),
      to.id,
      await sha256Hex(token),
      new Date(Date.now() + 7 * DAY).toISOString(),
    ),
  ]);
  const link = `${c.env.CONSOLE_ORIGIN ?? c.env.APP_ORIGIN}/set-password?token=${encodeURIComponent(token)}`;
  const body = `${from} has given you access to the Qrono Console, where Qrono staff look after customers' accounts. Choose a password to start.`;
  inBackground(
    asApp(c),
    sendEmail(c.env, {
      to: to.email,
      subject: "You've been added to the Qrono Console",
      text: [`Hi ${to.firstName},`, "", body, "", link, "", "This link works for 7 days."].join("\n"),
      html: layout(`Welcome, ${to.firstName}`, body, "Choose a password", link, "This link works for 7 days. If you weren't expecting it, you can ignore this email."),
    }),
  );
}

/** "ios 1.1.0 (45)" → "iPhone app 1.1.0 (build 45)"; "web 1.1.0" → "Web 1.1.0" (docs/RELEASES.md). */
function describeClient(client: string | null): string | null {
  const m = client?.match(/^(\w+) (\S+)(?: \((.+)\))?$/);
  if (!m) return null;
  const app = { ios: "iPhone app", android: "Android app", web: "Web", console: "Console", crm: "CRM" }[m[1]!] ?? m[1]!;
  return `${app} ${m[2]}${m[3] ? ` (build ${m[3]})` : ""}`;
}

/** "iPhone · Qrono app", "Chrome on Windows"… from a user agent, for the sign-ins list. */
function describeAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  if (/Expo|okhttp|CFNetwork|Qrono/i.test(ua)) return /Android|okhttp/i.test(ua) ? "Android · Qrono app" : "iPhone · Qrono app";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}
