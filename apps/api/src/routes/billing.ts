import { Hono, type Context } from "hono";
import { z } from "zod";
import { clientIp, minutesFrom, RULES, useAllowance } from "../auth/limits";
import { currentUser, inBackground, requireVerifiedUser } from "../auth/session";
import type { AppEnv, Env } from "../env";
import { fail } from "../errors";
import { newId, nowIso } from "../ids";
import { sendEmail } from "../mail";
import { agentDisplayName, findAgent, normalizeAgentCode } from "../sales/agentCodes";
import { MANAGERS, requireMembership } from "../teams/permissions";
import { json } from "../validation";
import { longDate, receiptEmail } from "../billing/emails";
import {
  FlutterwaveError,
  cancelCardRenewals,
  createCheckout,
  paymentsConfigured,
  validWebhookHash,
  verifyByReference,
  verifyTransaction,
  type FlwTransaction,
} from "../billing/flutterwave";
import { applyTransaction, classifyCheckout, ensureFlwPlan } from "../billing/payments";
import {
  loadPlan,
  loadPlans,
  loadSubscription,
  planInForce,
  priceOf,
  standing,
  usersCounted,
  type SubscriptionRow,
} from "../billing/state";

type Ctx = Context<AppEnv>;

const planField = z.enum(["starter", "standard"], { error: "Choose Starter or Standard." });
const cycleField = z.enum(["monthly", "annual"], { error: "Choose monthly or yearly." });
const methodField = z.enum(["card_auto", "pay_link"], { error: "Choose how you'd like to pay." });

/** Everything the Billing page shows (PRD §11.5). */
async function billingSummary(c: Ctx, teamId: string, isAdmin: boolean) {
  const db = c.env.DB;
  const sub = await loadSubscription(db, teamId);
  const s = standing(sub);
  const plan = await loadPlan(db, sub.plan_id);
  const inForce = await planInForce(db, sub);
  const plans = (await loadPlans(db)).filter((p) => p.id === "starter" || p.id === "standard");
  const pending = sub.pending_plan_id ? await loadPlan(db, sub.pending_plan_id) : null;
  const payments = isAdmin
    ? (
        await db
          .prepare(
            `SELECT p.id, p.plan_id, pl.name AS plan_name, p.billing_cycle, p.amount_kobo, p.paid_at, p.status
               FROM payments p JOIN plans pl ON pl.id = p.plan_id WHERE p.team_id = ? ORDER BY p.paid_at DESC LIMIT 50`,
          )
          .bind(teamId)
          .all<{ id: string; plan_id: string; plan_name: string; billing_cycle: string; amount_kobo: number; paid_at: string; status: string }>()
      ).results
    : [];
  return {
    subscription: {
      plan: { id: plan.id, name: plan.name },
      cycle: sub.billing_cycle,
      state: s.state,
      reason: s.reason,
      until: s.until,
      trialEndsAt: sub.trial_ends_at,
      periodEnd: sub.current_period_end,
      cancelAtPeriodEnd: sub.cancel_at_period_end === 1,
      paymentMethod: sub.payment_method,
      pending: pending ? { plan: { id: pending.id, name: pending.name }, cycle: sub.pending_billing_cycle } : null,
      priceKobo: sub.billing_cycle ? priceOf(plan, sub.billing_cycle) : null,
    },
    usage: { used: await usersCounted(db, teamId), limit: inForce.user_limit },
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      userLimit: p.user_limit,
      monthlyKobo: p.monthly_price_kobo,
      annualKobo: p.annual_price_kobo,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      plan: { id: p.plan_id, name: p.plan_name },
      cycle: p.billing_cycle,
      amountKobo: p.amount_kobo,
      paidAt: p.paid_at,
      status: p.status,
    })),
    canManageBilling: isAdmin,
    paymentsReady: paymentsConfigured(c.env),
  };
}

/** Stops the card renewing on Flutterwave (best effort) and switches renewals to emailed links. */
async function stopCardRenewal(env: Env, sub: SubscriptionRow) {
  if (sub.payment_method !== "card_auto" || !sub.flw_customer_email || !sub.billing_cycle) return;
  const plan = await loadPlan(env.DB, sub.plan_id);
  const flwPlan = sub.billing_cycle === "monthly" ? plan.flw_plan_id_monthly : plan.flw_plan_id_annual;
  if (flwPlan) await cancelCardRenewals(env, sub.flw_customer_email, flwPlan);
  await env.DB.prepare("UPDATE subscriptions SET payment_method = 'pay_link', updated_at = ? WHERE id = ?").bind(nowIso(), sub.id).run();
}

/** After a payment goes through: a receipt to the team's Admins. */
async function sendReceipt(env: Env, teamId: string, tx: FlwTransaction) {
  const row = await env.DB.prepare(
    `SELECT t.name AS team_name, t.timezone, pl.name AS plan_name, p.billing_cycle, p.amount_kobo, p.paid_at, s.current_period_end
       FROM payments p JOIN teams t ON t.id = p.team_id JOIN plans pl ON pl.id = p.plan_id JOIN subscriptions s ON s.team_id = t.id
      WHERE p.flw_transaction_id = ?`,
  )
    .bind(String(tx.id))
    .first<{ team_name: string; timezone: string; plan_name: string; billing_cycle: "monthly" | "annual"; amount_kobo: number; paid_at: string; current_period_end: string }>();
  if (!row) return;
  const { results } = await env.DB.prepare(
    `SELECT u.email FROM team_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = ? AND m.role = 'approver' AND m.status = 'active' AND u.deleted_at IS NULL`,
  )
    .bind(teamId)
    .all<{ email: string }>();
  const message = receiptEmail(
    row.team_name,
    row.plan_name,
    row.billing_cycle,
    row.amount_kobo,
    longDate(row.paid_at, row.timezone),
    longDate(row.current_period_end, row.timezone),
    `${env.APP_ORIGIN}/admin/billing`,
  );
  for (const r of results) await sendEmail(env, { to: r.email, ...message });
}

function providerDown(err: unknown): never {
  console.error("Flutterwave call failed", err);
  fail(502, "We couldn't reach the payment provider. Please try again in a minute.", { code: "payment_provider" });
}

/** Billing for one team, under /api/teams. */
export const teamBilling = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  /** QR052: plan, renewal date, people used, and (for Admins) payments. Admins and Planners can see it. */
  .get("/:teamId/billing", async (c) => {
    const teamId = c.req.param("teamId");
    const me = await requireMembership(c, teamId, MANAGERS);
    return c.json(await billingSummary(c, teamId, me.role === "approver"));
  })

  /**
   * QR050/QR051/QR053: start paying for a plan. Returns Flutterwave's checkout link.
   * Card payments renew automatically; bank transfer and USSD payers get a link before each renewal.
   */
  .post("/:teamId/billing/checkout", json(z.object({ plan: planField, cycle: cycleField, method: methodField })), async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, ["approver"]);
    if (!paymentsConfigured(c.env)) fail(503, "Payments aren't switched on yet. Please try again later.", { code: "payments_not_ready" });
    const { plan: planId, cycle, method } = c.req.valid("json");
    const db = c.env.DB;
    const sub = await loadSubscription(db, teamId);
    const target = await loadPlan(db, planId);
    const verdict = classifyCheckout(sub, await loadPlan(db, sub.plan_id), target, cycle);
    if (!verdict.ok) fail(409, verdict.message, { code: verdict.code });

    // A smaller plan only fits if the team isn't already bigger than it.
    const used = await usersCounted(db, teamId);
    if (used > target.user_limit) {
      fail(409, `The ${target.name} plan allows up to ${target.user_limit} people, and this team has ${used}. Choose a bigger plan, or remove people first.`, {
        code: "user_limit",
      });
    }

    const amount = priceOf(target, cycle)!;
    const txRef = `qrono_${newId()}`;
    const user = currentUser(c);
    const team = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(teamId).first<{ name: string }>();
    let link: string;
    try {
      const paymentPlanId = method === "card_auto" ? await ensureFlwPlan(c.env, target, cycle) : undefined;
      await db
        .prepare(
          `INSERT INTO billing_checkouts (tx_ref, team_id, plan_id, billing_cycle, payment_method, kind, amount_kobo, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(txRef, teamId, planId, cycle, method, verdict.kind, amount, user.id)
        .run();
      link = await createCheckout(c.env, {
        txRef,
        amountKobo: amount,
        redirectUrl: `${c.env.APP_ORIGIN}/admin/billing/return`,
        customer: { email: user.email, name: `${user.firstName} ${user.lastName}` },
        description: `${target.name} plan (${cycle === "monthly" ? "monthly" : "yearly"}) for ${team?.name ?? "your team"}`,
        paymentPlanId,
        // Payment plans only work with cards (Flutterwave), so automatic renewal means card.
        paymentOptions: method === "card_auto" ? "card" : "card,banktransfer,ussd",
        meta: { team_id: teamId, tx_ref: txRef },
      });
    } catch (err) {
      if (err instanceof FlutterwaveError) providerDown(err);
      throw err;
    }
    return c.json({ link, txRef }, 201);
  })

  /**
   * Back from Flutterwave's checkout: check the payment with Flutterwave directly (never trusting
   * the redirect), then apply it. The webhook does the same, so whichever arrives first wins.
   */
  .post(
    "/:teamId/billing/confirm",
    json(z.object({ txRef: z.string().min(1).max(100), transactionId: z.string().regex(/^\d{1,20}$/).optional() })),
    async (c) => {
      const teamId = c.req.param("teamId");
      const me = await requireMembership(c, teamId, MANAGERS);
      const { txRef, transactionId } = c.req.valid("json");
      const checkout = await c.env.DB.prepare("SELECT team_id FROM billing_checkouts WHERE tx_ref = ?").bind(txRef).first<{ team_id: string }>();
      if (!checkout || checkout.team_id !== teamId) fail(404, "We couldn't find that payment.");

      let tx: FlwTransaction;
      try {
        tx = transactionId ? await verifyTransaction(c.env, transactionId) : await verifyByReference(c.env, txRef);
      } catch (err) {
        if (err instanceof FlutterwaveError) providerDown(err);
        throw err;
      }
      // The transaction must be the one this checkout started.
      if (tx.tx_ref !== txRef) fail(400, "That payment doesn't match this checkout.");
      const result = await applyTransaction(c.env, tx);
      if (result.outcome === "applied") inBackground(c, sendReceipt(c.env, teamId, tx));
      return c.json({ outcome: result.outcome, ...(await billingSummary(c, teamId, me.role === "approver")) });
    },
  )

  /** QR053: move to a smaller plan, or yearly → monthly, from the next renewal. */
  .post("/:teamId/billing/change", json(z.object({ plan: planField, cycle: cycleField })), async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, ["approver"]);
    const { plan: planId, cycle } = c.req.valid("json");
    const db = c.env.DB;
    const sub = await loadSubscription(db, teamId);
    if (standing(sub).state !== "active") fail(409, "You can change plans while your subscription is active. Choose a plan to pay for instead.", { code: "not_active" });
    const target = await loadPlan(db, planId);
    const verdict = classifyCheckout(sub, await loadPlan(db, sub.plan_id), target, cycle);
    if (verdict.ok) fail(409, "That's an upgrade, which starts straight away: pay for it instead.", { code: "is_upgrade" });
    if (verdict.code !== "downgrade") fail(409, verdict.message, { code: verdict.code });
    const used = await usersCounted(db, teamId);
    await db
      .prepare("UPDATE subscriptions SET pending_plan_id = ?, pending_billing_cycle = ?, updated_at = ? WHERE id = ?")
      .bind(planId, cycle, nowIso(), sub.id)
      .run();
    // The card was paying for the old plan: stop it, and send a payment link for the new one before the renewal.
    try {
      await stopCardRenewal(c.env, sub);
    } catch (err) {
      console.error("Couldn't stop card renewal on plan change", err);
    }
    return c.json({
      ...(await billingSummary(c, teamId, true)),
      warning: used > target.user_limit ? `This team has ${used} people. From the change, nobody new can join until it's down to ${target.user_limit}.` : null,
    });
  })

  /** Undo a plan change that hasn't happened yet. */
  .delete("/:teamId/billing/change", async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, ["approver"]);
    await c.env.DB.prepare("UPDATE subscriptions SET pending_plan_id = NULL, pending_billing_cycle = NULL, updated_at = ? WHERE team_id = ?")
      .bind(nowIso(), teamId)
      .run();
    return c.json(await billingSummary(c, teamId, true));
  })

  /** QR054: cancel. Access continues until the end of the paid period. */
  .post("/:teamId/billing/cancel", async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, ["approver"]);
    const sub = await loadSubscription(c.env.DB, teamId);
    if (standing(sub).state !== "active") fail(409, "There's no paid subscription to cancel.", { code: "not_active" });
    try {
      await stopCardRenewal(c.env, sub);
    } catch (err) {
      if (err instanceof FlutterwaveError) providerDown(err);
      throw err;
    }
    await c.env.DB.prepare("UPDATE subscriptions SET cancel_at_period_end = 1, pending_plan_id = NULL, pending_billing_cycle = NULL, updated_at = ? WHERE id = ?")
      .bind(nowIso(), sub.id)
      .run();
    return c.json(await billingSummary(c, teamId, true));
  })

  /** Changed your mind before the period ended: keep the subscription (renewing by emailed link). */
  .post("/:teamId/billing/resume", async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, ["approver"]);
    const sub = await loadSubscription(c.env.DB, teamId);
    if (!sub.cancel_at_period_end || standing(sub).state !== "active") fail(409, "There's no cancellation to undo.", { code: "not_cancelled" });
    await c.env.DB.prepare("UPDATE subscriptions SET cancel_at_period_end = 0, payment_method = 'pay_link', updated_at = ? WHERE id = ?")
      .bind(nowIso(), sub.id)
      .run();
    return c.json(await billingSummary(c, teamId, true));
  });

/**
 * Flutterwave's webhook, at /api/billing/flutterwave/webhook. Outside the same-origin check
 * (Flutterwave calls it from its servers) but protected by the secret hash. Every payment it
 * reports is checked with Flutterwave's verify endpoint before anything is given.
 */
export const billingWebhooks = new Hono<AppEnv>().post("/flutterwave/webhook", async (c) => {
  if (!validWebhookHash(c.env, c.req.header("verif-hash"))) return c.json({ error: "Invalid signature" }, 401);
  const raw = await c.req.text();
  let body: { event?: string; "event.type"?: string; data?: Record<string, unknown> };
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }
  const type = body.event ?? body["event.type"] ?? "unknown";
  const data = body.data ?? {};
  const eventId = newId();
  await c.env.DB.prepare("INSERT INTO flutterwave_events (id, event_type, reference, payload) VALUES (?, ?, ?, ?)")
    .bind(eventId, type, typeof data.tx_ref === "string" ? data.tx_ref : data.id != null ? String(data.id) : null, raw.slice(0, 20_000))
    .run();

  let outcome = "ignored";
  if (type === "charge.completed" && data.id != null) {
    // If Flutterwave can't be reached, answer with an error so it tries again later.
    const tx = await verifyTransaction(c.env, String(data.id)).catch((err) => {
      console.error("Webhook verify failed", err);
      return null;
    });
    if (!tx) return c.json({ error: "Couldn't verify the transaction yet" }, 503);
    const result = await applyTransaction(c.env, tx);
    outcome = result.outcome;
    if (result.outcome === "applied" && result.teamId) inBackground(c, sendReceipt(c.env, result.teamId, tx));
  } else if (type === "subscription.cancelled") {
    // A card subscription ended on Flutterwave's side (cancelled, or three failed charges): renew by emailed link instead.
    const email = (data.customer as { email?: string; customer_email?: string } | undefined)?.email ?? (data.customer as { customer_email?: string } | undefined)?.customer_email;
    if (email) {
      await c.env.DB.prepare("UPDATE subscriptions SET payment_method = 'pay_link', updated_at = ? WHERE payment_method = 'card_auto' AND flw_customer_email = ?")
        .bind(nowIso(), email)
        .run();
      outcome = "card_renewal_stopped";
    }
  }
  await c.env.DB.prepare("UPDATE flutterwave_events SET outcome = ?, processed_at = ? WHERE id = ?").bind(outcome, nowIso(), eventId).run();
  return c.json({ ok: true });
});

/**
 * Checks an agent code as it's typed at sign-up (QR047) and shows whose it is ("Tunde A.").
 * Limited per network address so codes can't be guessed by trying many.
 */
export const agentCodes = new Hono<AppEnv>().get("/:code", async (c) => {
  const blocked = await useAllowance(c.env.DB, `agent-code:${clientIp(c)}`, RULES.agentCodePerIp);
  if (blocked) fail(429, `Too many tries. Please wait ${minutesFrom(Date.now(), blocked)} and try again.`, { code: "rate_limited" });
  const code = normalizeAgentCode(c.req.param("code"));
  if (!code) fail(400, "Agent codes are 6 letters and numbers, like K7M9TX.", { code: "agent_code_invalid" });
  const agent = await findAgent(c.env.DB, code);
  if (!agent) fail(404, "We couldn't find that code. Check it with your agent, or leave it empty.", { code: "agent_code_unknown" });
  return c.json({ agent: { code, name: agentDisplayName(agent) } });
});
