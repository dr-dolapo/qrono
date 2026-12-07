import type { Env } from "../env";
import { nowIso } from "../ids";
import { sendEmail, type OutgoingEmail } from "../mail";
import { longDate, paymentOverdueEmail, planLine, renewalDueEmail, trialEndedEmail, trialEndingEmail } from "./emails";
import { GRACE_DAYS, isoPlusDays, loadPlans, priceOf, type Cycle } from "./state";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Card renewals can take a few hours to come through; wait before calling one missed. */
const CARD_SETTLE = 6 * HOUR;

interface DueRow {
  id: string;
  team_id: string;
  team_name: string;
  timezone: string;
  trial_ends_at: string;
  current_period_end: string | null;
  billing_cycle: Cycle | null;
  plan_id: string;
  pending_plan_id: string | null;
  pending_billing_cycle: Cycle | null;
  payment_method: "card_auto" | "pay_link" | null;
}

/**
 * Billing work for the cron trigger (PRD §11.2–11.3): trial reminders, renewal notices,
 * overdue notices, and saving "read-only" once access has ended. Each email is claimed in
 * billing_notices before it's sent, so overlapping runs never send it twice.
 * Returns how many emails went out.
 */
export async function runBillingJobs(env: Env, now = Date.now()): Promise<number> {
  const db = env.DB;
  const iso = (ms: number) => new Date(ms).toISOString();
  const link = `${env.APP_ORIGIN}/admin/billing`;
  let sent = 0;

  // Claim a notice; false if it already went out.
  const claim = async (subId: string, kind: string, periodKey: string) => {
    const res = await db
      .prepare("INSERT INTO billing_notices (subscription_id, kind, period_key) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(subId, kind, periodKey)
      .run();
    return res.meta.changes > 0;
  };
  const toAdmins = async (teamId: string, message: Omit<OutgoingEmail, "to">) => {
    const { results } = await db
      .prepare(
        `SELECT u.email FROM team_memberships m JOIN users u ON u.id = m.user_id
          WHERE m.team_id = ? AND m.role = 'approver' AND m.status = 'active' AND u.deleted_at IS NULL`,
      )
      .bind(teamId)
      .all<{ email: string }>();
    for (const r of results) if (await sendEmail(env, { to: r.email, ...message })) sent += 1;
  };
  const select = (where: string, ...params: unknown[]) =>
    db
      .prepare(
        `SELECT s.id, s.team_id, t.name AS team_name, t.timezone, s.trial_ends_at, s.current_period_end, s.billing_cycle,
                s.plan_id, s.pending_plan_id, s.pending_billing_cycle, s.payment_method
           FROM subscriptions s JOIN teams t ON t.id = s.team_id WHERE ${where}`,
      )
      .bind(...params)
      .all<DueRow>()
      .then((r) => r.results);

  const plans = await loadPlans(db);
  const planLines = plans.filter((p) => p.id === "starter" || p.id === "standard").map(planLine);

  // Trials: two days before the end, the last day, and when it has ended (within a day of it).
  for (const s of await select("s.status = 'trialing' AND s.trial_ends_at <= ? AND s.trial_ends_at > ?", iso(now + 2 * DAY), iso(now - DAY))) {
    const end = Date.parse(s.trial_ends_at);
    if (now >= end) {
      if (await claim(s.id, "trial_ended", s.trial_ends_at)) await toAdmins(s.team_id, trialEndedEmail(s.team_name, link));
    } else if (now >= end - DAY) {
      if (await claim(s.id, "trial_last_day", s.trial_ends_at)) {
        await toAdmins(s.team_id, trialEndingEmail(s.team_name, longDate(s.trial_ends_at, s.timezone), true, link, planLines));
      }
    } else if (await claim(s.id, "trial_2_days", s.trial_ends_at)) {
      await toAdmins(s.team_id, trialEndingEmail(s.team_name, longDate(s.trial_ends_at, s.timezone), false, link, planLines));
    }
  }

  // Pay-by-link renewals: a payment link 7 days before (for the plan they'll be on next).
  for (const s of await select(
    "s.status = 'active' AND s.plan_id <> 'enterprise' AND s.cancel_at_period_end = 0 AND s.payment_method = 'pay_link' AND s.current_period_end <= ? AND s.current_period_end > ?",
    iso(now + 7 * DAY),
    iso(now),
  )) {
    if (!(await claim(s.id, "renewal_due", s.current_period_end!))) continue;
    const plan = plans.find((p) => p.id === (s.pending_plan_id ?? s.plan_id));
    const cycle = s.pending_billing_cycle ?? s.billing_cycle!;
    const amount = plan ? priceOf(plan, cycle) : null;
    if (plan && amount) {
      await toAdmins(s.team_id, renewalDueEmail(s.team_name, plan.name, cycle, amount, longDate(s.current_period_end!, s.timezone), link));
    }
  }

  // Missed renewals (QR057): once the renewal date has passed (cards get a few hours to settle).
  for (const s of await select(
    // Enterprise campuses are invoiced to their organisation, not emailed one by one.
    "s.status = 'active' AND s.plan_id <> 'enterprise' AND s.cancel_at_period_end = 0 AND s.current_period_end <= ? AND s.current_period_end > ?",
    iso(now),
    iso(now - GRACE_DAYS * DAY),
  )) {
    const end = Date.parse(s.current_period_end!);
    if (s.payment_method === "card_auto" && now < end + CARD_SETTLE) continue;
    if (await claim(s.id, "payment_overdue", s.current_period_end!)) {
      await toAdmins(s.team_id, paymentOverdueEmail(s.team_name, longDate(isoPlusDays(s.current_period_end!, GRACE_DAYS), s.timezone), link));
    }
  }

  // Save "read-only" for teams whose access has ended. (The API already works this out from
  // the dates; this keeps the stored status, and reports, accurate.)
  await db.batch([
    db.prepare("UPDATE subscriptions SET status = 'read_only', updated_at = ? WHERE status = 'trialing' AND trial_ends_at <= ?").bind(nowIso(), iso(now)),
    db
      .prepare(
        `UPDATE subscriptions SET status = 'read_only', updated_at = ?
          WHERE status = 'active' AND ((cancel_at_period_end = 1 AND current_period_end <= ?) OR current_period_end <= ?)`,
      )
      .bind(nowIso(), iso(now), iso(now - GRACE_DAYS * DAY)),
  ]);
  return sent;
}
