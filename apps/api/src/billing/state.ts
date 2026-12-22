import type { Context } from "hono";
import { isMobileClient } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId } from "../ids";

/** PRD §11. */
export const TRIAL_DAYS = 7;
/** Days a team keeps full access after a renewal is missed, before it turns read-only. */
export const GRACE_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;

export type PlanId = "trial" | "starter" | "standard" | "enterprise";
export type PaidPlanId = "starter" | "standard";
export type Cycle = "monthly" | "annual";
export type PaymentMethod = "card_auto" | "pay_link";

export interface PlanRow {
  id: PlanId;
  name: string;
  user_limit: number;
  monthly_price_kobo: number | null;
  annual_price_kobo: number | null;
  /** Paystack plan codes (PLN_…), created the first time a card subscription needs them. */
  provider_plan_monthly: string | null;
  provider_plan_annual: string | null;
  sort_order: number;
}

export interface SubscriptionRow {
  id: string;
  team_id: string;
  plan_id: PlanId;
  billing_cycle: Cycle | null;
  status: "trialing" | "active" | "read_only";
  trial_ends_at: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: number;
  pending_plan_id: PlanId | null;
  pending_billing_cycle: Cycle | null;
  payment_method: PaymentMethod | null;
  /** Who paid last; card renewals are matched to the team by it. */
  payer_email: string | null;
  provider_subscription_id: string | null;
  first_paid_at: string | null;
}

/** What a team can do right now, worked out from the dates (never trusting a late background job). */
export type BillingState = "trialing" | "active" | "past_due" | "read_only";
export type ReadOnlyReason = "trial_ended" | "cancelled" | "unpaid";

export interface Standing {
  state: BillingState;
  reason: ReadOnlyReason | null;
  /** When access changes next: trial end, renewal date, or end of the grace period. */
  until: string | null;
}

export function priceOf(plan: PlanRow, cycle: Cycle): number | null {
  return cycle === "monthly" ? plan.monthly_price_kobo : plan.annual_price_kobo;
}

/** One month or one year after `from` (calendar months; 31 Jan + 1 month = 28/29 Feb). */
export function addPeriod(from: number, cycle: Cycle): number {
  const d = new Date(from);
  const day = d.getUTCDate();
  if (cycle === "annual") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  // Keep end-of-month dates from spilling into the next month.
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.getTime();
}

export const isoPlusDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString();

export function standing(sub: SubscriptionRow, now = Date.now()): Standing {
  const reasonFor = (): ReadOnlyReason => (!sub.first_paid_at ? "trial_ended" : sub.cancel_at_period_end ? "cancelled" : "unpaid");
  if (sub.status === "trialing") {
    return now < Date.parse(sub.trial_ends_at)
      ? { state: "trialing", reason: null, until: sub.trial_ends_at }
      : { state: "read_only", reason: "trial_ended", until: null };
  }
  if (sub.status === "active" && sub.current_period_end) {
    const end = Date.parse(sub.current_period_end);
    if (now < end) return { state: "active", reason: null, until: sub.current_period_end };
    if (sub.cancel_at_period_end) return { state: "read_only", reason: "cancelled", until: null };
    const graceEnd = end + GRACE_DAYS * DAY;
    if (now < graceEnd) return { state: "past_due", reason: null, until: new Date(graceEnd).toISOString() };
    return { state: "read_only", reason: "unpaid", until: null };
  }
  return { state: "read_only", reason: reasonFor(), until: null };
}

export async function loadPlans(db: D1Database): Promise<PlanRow[]> {
  const { results } = await db.prepare("SELECT * FROM plans WHERE active = 1 ORDER BY sort_order").all<PlanRow>();
  return results;
}

export async function loadPlan(db: D1Database, id: PlanId): Promise<PlanRow> {
  const plan = await db.prepare("SELECT * FROM plans WHERE id = ?").bind(id).first<PlanRow>();
  if (!plan) throw new Error(`Unknown plan ${id}`);
  return plan;
}

/** A trial subscription for a new team. */
export function trialSubscription(db: D1Database, teamId: string, now = Date.now()) {
  return db
    .prepare("INSERT INTO subscriptions (id, team_id, plan_id, status, trial_ends_at) VALUES (?, ?, 'trial', 'trialing', ?)")
    .bind(newId(), teamId, new Date(now + TRIAL_DAYS * DAY).toISOString());
}

/**
 * The team's subscription. Teams made before billing (or by hand) get a trial on first look,
 * so every team always has one.
 */
export async function loadSubscription(db: D1Database, teamId: string): Promise<SubscriptionRow> {
  const sub = await db.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(teamId).first<SubscriptionRow>();
  if (sub) return sub;
  await trialSubscription(db, teamId).run();
  return (await db.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(teamId).first<SubscriptionRow>())!;
}

/** The plan whose limits apply now: Standard limits during the trial. */
export async function planInForce(db: D1Database, sub: SubscriptionRow): Promise<PlanRow> {
  return loadPlan(db, sub.status === "trialing" ? "trial" : sub.plan_id);
}

const READ_ONLY_MESSAGES: Record<ReadOnlyReason, string> = {
  trial_ended: "Your free trial has ended. An Admin can choose a plan on the Billing page to keep planning. Everything you've made is safe.",
  cancelled: "This team's subscription has ended. An Admin can choose a plan on the Billing page to keep planning. Everything you've made is safe.",
  unpaid: "This team's renewal hasn't been paid. An Admin can pay on the Billing page to keep planning. Everything you've made is safe.",
};

/**
 * What the phone apps show instead. App Store rules don't let an app point people to paying outside
 * it, so these name no plan, price, Billing page or upgrade: they say what happened and who to ask.
 * Old app builds get these too, since the server decides.
 */
const MOBILE_READ_ONLY_MESSAGE = "This team is view-only for now, so changes can't be made. Ask your team's Admin about it. Everything you've made is safe.";
const mobileUserLimitMessage = (used: number) => `This team has room for ${used} people and they're all taken. Ask your team's Admin about it.`;

/**
 * Stops planning when a team is read-only (PRD §11.2): creating, editing, sending for review,
 * approving and starting events, and inviting people. Viewing everything still works, and an
 * event that is already live runs to its end.
 */
export async function assertTeamCanPlan(c: Context<AppEnv>, teamId: string): Promise<void> {
  const sub = await loadSubscription(c.env.DB, teamId);
  const s = standing(sub);
  if (s.state === "read_only")
    fail(402, isMobileClient(c) ? MOBILE_READ_ONLY_MESSAGE : READ_ONLY_MESSAGES[s.reason ?? "trial_ended"], { code: "read_only" });
}

/** People counted against the plan's limit: active members plus email invites still waiting (guests don't count). */
export async function usersCounted(db: D1Database, teamId: string, now = new Date().toISOString()): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM team_memberships WHERE team_id = ? AND status = 'active')
            + (SELECT COUNT(*) FROM team_invites WHERE team_id = ? AND channel = 'email' AND status = 'pending' AND expires_at > ?) AS n`,
    )
    .bind(teamId, teamId, now)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Refuses to add `adding` more people when that would take the team past its plan's limit (PRD §11.4). */
export async function assertRoomFor(c: Context<AppEnv>, teamId: string, adding = 1, options: { replacingInviteFor?: string } = {}): Promise<void> {
  const db = c.env.DB;
  const sub = await loadSubscription(db, teamId);
  const plan = await planInForce(db, sub);
  let used = await usersCounted(db, teamId);
  if (options.replacingInviteFor) {
    // Re-inviting someone replaces their earlier invite, so it doesn't take a second place.
    const again = await db
      .prepare("SELECT 1 FROM team_invites WHERE team_id = ? AND channel = 'email' AND status = 'pending' AND recipient = ? AND expires_at > ?")
      .bind(teamId, options.replacingInviteFor, new Date().toISOString())
      .first();
    if (again) used -= 1;
  }
  if (used + adding > plan.user_limit) {
    if (isMobileClient(c)) fail(409, mobileUserLimitMessage(plan.user_limit), { code: "user_limit" });
    const what = sub.status === "trialing" ? "The free trial allows" : `The ${plan.name} plan allows`;
    fail(409, `${what} up to ${plan.user_limit} people, and this team has ${used}. An Admin can upgrade on the Billing page.`, {
      code: "user_limit",
    });
  }
}
