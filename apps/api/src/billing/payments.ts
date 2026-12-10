import type { Env } from "../env";
import { sendEmail } from "../mail";
import { firstEnterpriseEmail } from "../crm/emails";
import { recordCommission } from "../crm/commission";
import { longDate, receiptEmail } from "./emails";
import { newId, nowIso } from "../ids";
import { cancelCardRenewals, createPaymentPlan, toKobo, type FlwTransaction } from "./flutterwave";
import {
  addPeriod,
  loadPlan,
  priceOf,
  standing,
  type Cycle,
  type PaidPlanId,
  type PaymentMethod,
  type PlanRow,
  type SubscriptionRow,
} from "./state";

export type CheckoutKind = "new" | "renewal" | "upgrade";

/** Flutterwave's fee on a payment, in kobo (0 if it didn't say). */
const feeOf = (tx: FlwTransaction) => (typeof tx.app_fee === "number" && tx.app_fee > 0 ? toKobo(tx.app_fee) : 0);

/** How much a plan is worth per year, to compare plans and cycles. */
const yearlyValue = (plan: PlanRow, cycle: Cycle) => (cycle === "annual" ? plan.annual_price_kobo! : plan.monthly_price_kobo! * 12);

export type Classification =
  | { ok: true; kind: CheckoutKind }
  | { ok: false; code: "auto_renews" | "downgrade" | "enterprise"; message: string };

/**
 * What paying for `target` means for this team right now (PRD §11.3):
 *  - on the trial, read-only or overdue: a new paid period;
 *  - already paid, same plan and cycle: paying the next renewal early (pay-by-link only);
 *  - already paid, a bigger plan or monthly → yearly: an upgrade, straight away;
 *  - already paid, a smaller plan or yearly → monthly: a downgrade, which waits for the renewal.
 */
export function classifyCheckout(sub: SubscriptionRow, current: PlanRow, target: PlanRow, cycle: Cycle, now = Date.now()): Classification {
  if (sub.plan_id === "enterprise") {
    return { ok: false, code: "enterprise", message: "This team is on your organisation's Enterprise plan, so there's nothing to pay here." };
  }
  const { state } = standing(sub, now);
  if (state !== "active") return { ok: true, kind: "new" };

  if (sub.plan_id === target.id && sub.billing_cycle === cycle) {
    if (sub.payment_method === "card_auto" && !sub.cancel_at_period_end) {
      return { ok: false, code: "auto_renews", message: "Your card renews automatically, so there's nothing to pay yet." };
    }
    return { ok: true, kind: "renewal" };
  }
  if (yearlyValue(target, cycle) > yearlyValue(current, sub.billing_cycle!)) return { ok: true, kind: "upgrade" };
  return {
    ok: false,
    code: "downgrade",
    message: "Moving to a smaller plan or to monthly billing takes effect at your next renewal. Use Change plan instead.",
  };
}

/** The Flutterwave payment plan a card subscription renews against, created the first time it's needed. */
export async function ensureFlwPlan(env: Env, plan: PlanRow, cycle: Cycle): Promise<string> {
  const existing = cycle === "monthly" ? plan.flw_plan_id_monthly : plan.flw_plan_id_annual;
  if (existing) return existing;
  const id = await createPaymentPlan(env, {
    name: `Qrono ${plan.name} (${cycle === "monthly" ? "monthly" : "yearly"})`,
    amountKobo: priceOf(plan, cycle)!,
    interval: cycle === "monthly" ? "monthly" : "yearly",
  });
  const column = cycle === "monthly" ? "flw_plan_id_monthly" : "flw_plan_id_annual";
  await env.DB.prepare(`UPDATE plans SET ${column} = ?, updated_at = ? WHERE id = ?`).bind(id, nowIso(), plan.id).run();
  return id;
}

interface CheckoutRow {
  tx_ref: string;
  team_id: string;
  plan_id: PaidPlanId;
  billing_cycle: Cycle;
  payment_method: PaymentMethod;
  kind: CheckoutKind;
  amount_kobo: number;
  status: "pending" | "paid" | "failed";
}

export type ApplyOutcome =
  | "applied"
  | "duplicate"
  | "not_successful"
  | "wrong_currency"
  | "underpaid"
  | "unmatched";

/**
 * Gives the team what a verified, successful Flutterwave payment paid for. Safe to call more
 * than once for the same transaction (the redirect back and the webhook both call it).
 */
export async function applyTransaction(env: Env, tx: FlwTransaction, now = Date.now()): Promise<{ outcome: ApplyOutcome; teamId?: string }> {
  const db = env.DB;
  const checkout = tx.tx_ref
    ? await db.prepare("SELECT * FROM billing_checkouts WHERE tx_ref = ?").bind(tx.tx_ref).first<CheckoutRow>()
    : null;

  if (tx.status !== "successful") {
    if (checkout?.status === "pending") {
      await db.prepare("UPDATE billing_checkouts SET status = 'failed', updated_at = ? WHERE tx_ref = ?").bind(nowIso(), checkout.tx_ref).run();
    }
    return { outcome: "not_successful", teamId: checkout?.team_id };
  }
  if (tx.currency !== "NGN") return { outcome: "wrong_currency", teamId: checkout?.team_id };
  const seen = await db.prepare("SELECT team_id FROM payments WHERE flw_transaction_id = ?").bind(String(tx.id)).first<{ team_id: string | null }>();
  if (seen) return { outcome: "duplicate", teamId: seen.team_id ?? undefined };

  const paid = toKobo(tx.amount);
  if (tx.tx_ref?.startsWith("qrono_ent_")) return applyEnterprisePayment(env, tx, paid, now);
  let sub: SubscriptionRow | null = null;
  let purchase: { planId: PaidPlanId; cycle: Cycle; method: PaymentMethod; kind: CheckoutKind; price: number };

  if (checkout) {
    if (paid < checkout.amount_kobo) return { outcome: "underpaid", teamId: checkout.team_id };
    sub = await db.prepare("SELECT * FROM subscriptions WHERE team_id = ?").bind(checkout.team_id).first<SubscriptionRow>();
    // A checkout that's already been paid, charged again (a card renewal reusing its reference), is a renewal.
    const kind: CheckoutKind = checkout.status === "paid" ? "renewal" : checkout.kind;
    purchase = { planId: checkout.plan_id, cycle: checkout.billing_cycle, method: checkout.payment_method, kind, price: checkout.amount_kobo };
  } else {
    // A card renewal Flutterwave charged by itself: match the payer's email and the amount
    // to a card subscription, the one that's most due first.
    const { results } = await db
      .prepare(
        `SELECT s.* FROM subscriptions s JOIN plans p ON p.id = s.plan_id
          WHERE s.payment_method = 'card_auto' AND s.flw_customer_email = ? AND s.status <> 'trialing'
            AND (CASE s.billing_cycle WHEN 'monthly' THEN p.monthly_price_kobo ELSE p.annual_price_kobo END) = ?
          ORDER BY s.current_period_end`,
      )
      .bind(tx.customer?.email ?? "", paid)
      .all<SubscriptionRow>();
    sub = results[0] ?? null;
    if (!sub) return { outcome: "unmatched" };
    purchase = { planId: sub.plan_id as PaidPlanId, cycle: sub.billing_cycle!, method: "card_auto", kind: "renewal", price: paid };
  }
  if (!sub) return { outcome: "unmatched" };

  const target = await loadPlan(db, purchase.planId);
  const current = await loadPlan(db, sub.plan_id);
  const s = standing(sub, now);
  const paidAt = Date.parse(tx.created_at) || now;

  // When the new paid period starts and ends.
  let start: number;
  let end: number;
  if (purchase.kind === "upgrade" && s.state === "active" && sub.current_period_start && sub.current_period_end && sub.billing_cycle) {
    // Unused time on the old plan is credited as extra time on the new one, by value. (A period
    // paid during the trial hasn't started yet: the upgrade starts with it, keeping the trial days.)
    const oldStart = Date.parse(sub.current_period_start);
    const oldEnd = Date.parse(sub.current_period_end);
    start = Math.max(now, oldStart);
    const oldPrice = priceOf(current, sub.billing_cycle) ?? 0;
    const unusedValue = oldEnd > start ? (oldPrice * (oldEnd - start)) / (oldEnd - oldStart) : 0;
    const newLength = addPeriod(start, purchase.cycle) - start;
    const extra = purchase.price > 0 ? (unusedValue / purchase.price) * newLength : 0;
    end = addPeriod(start, purchase.cycle) + Math.round(extra);
  } else if (s.state === "trialing") {
    // Paying during the trial doesn't cut it short.
    start = Math.max(now, Date.parse(sub.trial_ends_at));
    end = addPeriod(start, purchase.cycle);
  } else if ((s.state === "active" || s.state === "past_due") && sub.current_period_end) {
    // Renewing (early, on time or a little late) carries on from where the last period ended.
    start = Date.parse(sub.current_period_end);
    end = addPeriod(start, purchase.cycle);
  } else {
    start = now;
    end = addPeriod(start, purchase.cycle);
  }

  // Credit the sales agent if this payment falls inside their 12-month window (PRD §12.3).
  const attribution = await db
    .prepare("SELECT id, sales_user_id, window_ends_at FROM attributions WHERE team_id = ?")
    .bind(sub.team_id)
    .first<{ id: string; sales_user_id: string; window_ends_at: string | null }>();
  const windowEnd = attribution ? attribution.window_ends_at ?? new Date(addPeriod(paidAt, "annual")).toISOString() : null;
  const creditedTo = attribution && paidAt < Date.parse(windowEnd!) ? attribution.sales_user_id : null;

  const payer = tx.customer?.email ?? sub.flw_customer_email;
  // A card on another plan (or replaced by paying by link) must stop renewing, or it would charge twice.
  const switchingCard =
    sub.payment_method === "card_auto" && (purchase.planId !== sub.plan_id || purchase.cycle !== sub.billing_cycle || purchase.method !== "card_auto");
  const iso = (ms: number) => new Date(ms).toISOString();
  const paymentId = newId();
  const statements = [
    db
      .prepare(
        `INSERT INTO payments (id, team_id, plan_id, billing_cycle, amount_kobo, fee_kobo, kind, tx_ref, flw_transaction_id, paid_at, credited_to)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(paymentId, sub.team_id, purchase.planId, purchase.cycle, paid, feeOf(tx), purchase.kind, tx.tx_ref ?? null, String(tx.id), iso(paidAt), creditedTo),
    db
      .prepare(
        `UPDATE subscriptions SET plan_id = ?, billing_cycle = ?, status = 'active', current_period_start = ?, current_period_end = ?,
                cancel_at_period_end = 0, pending_plan_id = NULL, pending_billing_cycle = NULL, payment_method = ?,
                flw_customer_email = ?, first_paid_at = COALESCE(first_paid_at, ?), updated_at = ?
          WHERE id = ?`,
      )
      .bind(purchase.planId, purchase.cycle, iso(start), iso(end), purchase.method, payer, iso(paidAt), nowIso(), sub.id),
  ];
  if (checkout) {
    statements.push(db.prepare("UPDATE billing_checkouts SET status = 'paid', updated_at = ? WHERE tx_ref = ?").bind(nowIso(), checkout.tx_ref));
  }
  if (attribution && !attribution.window_ends_at) {
    statements.push(db.prepare("UPDATE attributions SET window_ends_at = ? WHERE id = ?").bind(windowEnd, attribution.id));
  }
  try {
    await db.batch(statements);
  } catch (err) {
    // The webhook and the browser coming back can arrive together: if the other one has just
    // recorded this payment, this one is a duplicate (the batch rolled back, so nothing was applied twice).
    const recorded = await db.prepare("SELECT 1 FROM payments WHERE flw_transaction_id = ?").bind(String(tx.id)).first();
    if (recorded) return { outcome: "duplicate", teamId: sub.team_id };
    throw err;
  }

  await recordCommission(db, paymentId).catch((err) => console.error("Couldn't work out commission", paymentId, err));

  // Moving a card subscription to another plan: stop the old card renewal.
  if (switchingCard && payer) {
    const oldFlwPlan = sub.billing_cycle === "monthly" ? current.flw_plan_id_monthly : current.flw_plan_id_annual;
    if (oldFlwPlan) await cancelCardRenewals(env, payer, oldFlwPlan).catch((err) => console.error("Couldn't stop the old card renewal", err));
  }
  return { outcome: "applied", teamId: sub.team_id };
}

/**
 * PRD §11.6: the yearly Enterprise invoice is paid. Every campus of the organisation moves to
 * Enterprise for a year (carrying on from the last renewal date if it's a renewal). The first time
 * any organisation is activated, the product owner gets the reminder to plan the head-office view.
 */
async function applyEnterprisePayment(env: Env, tx: FlwTransaction, paid: number, now: number): Promise<{ outcome: ApplyOutcome; teamId?: string }> {
  const db = env.DB;
  const invoice = await db
    .prepare("SELECT * FROM enterprise_invoices WHERE tx_ref = ?")
    .bind(tx.tx_ref)
    .first<{ tx_ref: string; enterprise_account_id: string; amount_kobo: number; status: string }>();
  if (!invoice) return { outcome: "unmatched" };
  if (paid < invoice.amount_kobo) return { outcome: "underpaid" };
  const account = (await db.prepare("SELECT * FROM enterprise_accounts WHERE id = ?").bind(invoice.enterprise_account_id).first<{
    id: string; name: string; campus_count: number; renews_at: string | null; activated_at: string | null; credited_to: string | null;
  }>())!;
  const paidAt = Date.parse(tx.created_at) || now;
  const start = account.renews_at && Date.parse(account.renews_at) > now ? Date.parse(account.renews_at) : now;
  const end = addPeriod(start, "annual");
  const iso = (ms: number) => new Date(ms).toISOString();
  // Credited for the first 12 months after activation, like other plans (PRD §12.3).
  const creditedTo = account.credited_to && (!account.activated_at || paidAt < addPeriod(Date.parse(account.activated_at), "annual")) ? account.credited_to : null;
  const paymentId = newId();
  const firstEver = !account.activated_at && !(await db.prepare("SELECT 1 FROM enterprise_accounts WHERE activated_at IS NOT NULL").first());
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO payments (id, enterprise_account_id, plan_id, billing_cycle, amount_kobo, fee_kobo, kind, tx_ref, flw_transaction_id, paid_at, credited_to)
           VALUES (?, ?, 'enterprise', 'annual', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(paymentId, account.id, paid, feeOf(tx), account.activated_at ? "renewal" : "new", tx.tx_ref, String(tx.id), iso(paidAt), creditedTo),
      db.prepare("UPDATE enterprise_invoices SET status = 'paid', updated_at = ? WHERE tx_ref = ?").bind(nowIso(), invoice.tx_ref),
      db
        .prepare("UPDATE enterprise_accounts SET status = 'active', renews_at = ?, activated_at = COALESCE(activated_at, ?), updated_at = ? WHERE id = ?")
        .bind(iso(end), iso(paidAt), nowIso(), account.id),
      db
        .prepare(
          `UPDATE subscriptions SET plan_id = 'enterprise', billing_cycle = 'annual', status = 'active', current_period_start = ?, current_period_end = ?,
                  cancel_at_period_end = 0, pending_plan_id = NULL, pending_billing_cycle = NULL, payment_method = 'pay_link',
                  first_paid_at = COALESCE(first_paid_at, ?), updated_at = ?
            WHERE team_id IN (SELECT id FROM teams WHERE enterprise_account_id = ?)`,
        )
        .bind(iso(start), iso(end), iso(paidAt), nowIso(), account.id),
      db
        .prepare("UPDATE attributions SET window_ends_at = COALESCE(window_ends_at, ?) WHERE team_id IN (SELECT id FROM teams WHERE enterprise_account_id = ?)")
        .bind(iso(addPeriod(paidAt, "annual")), account.id),
    ]);
  } catch (err) {
    if (await db.prepare("SELECT 1 FROM payments WHERE flw_transaction_id = ?").bind(String(tx.id)).first()) return { outcome: "duplicate" };
    throw err;
  }
  await recordCommission(db, paymentId).catch((err) => console.error("Couldn't work out commission", paymentId, err));
  const contact = await db.prepare("SELECT contact_email FROM enterprise_accounts WHERE id = ?").bind(account.id).first<{ contact_email: string }>();
  if (contact) {
    await sendEmail(env, {
      to: contact.contact_email,
      ...receiptEmail(`${account.name} (${account.campus_count} campuses)`, "Enterprise", "annual", paid, longDate(iso(paidAt), "Africa/Lagos"), longDate(iso(end), "Africa/Lagos"), env.APP_ORIGIN),
    });
  }
  if (firstEver && env.PRODUCT_OWNER_EMAIL) {
    await sendEmail(env, { to: env.PRODUCT_OWNER_EMAIL, ...firstEnterpriseEmail(account.name, account.campus_count) });
  }
  return { outcome: "applied" };
}
