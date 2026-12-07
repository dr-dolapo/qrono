import clsx from "clsx";
import { useState } from "react";
import { toast } from "sonner";
import { ApiError, api, naira, type BillingCycle, type BillingSummary, type PaymentMethod } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { Skeleton } from "../../components/Skeleton";
import { StatCard } from "../../components/StatCard";
import { billingChanged, billingDate, daysUntil, rememberCheckout, useBilling } from "../../billing";

type Plan = BillingSummary["plans"][number];
const priceFor = (p: Plan, cycle: BillingCycle) => (cycle === "monthly" ? p.monthlyKobo : p.annualKobo);
const yearlyValue = (p: Plan, cycle: BillingCycle) => (cycle === "annual" ? p.annualKobo : p.monthlyKobo * 12);
const per = (cycle: BillingCycle) => (cycle === "monthly" ? "a month" : "a year");

/** What choosing this plan would mean for the team now (mirrors the API's rules). */
function relation(b: BillingSummary, plan: Plan, cycle: BillingCycle): "pay" | "current" | "renew" | "upgrade" | "downgrade" {
  const s = b.subscription;
  if (s.state !== "active") return "pay";
  if (s.plan.id === plan.id && s.cycle === cycle) return s.paymentMethod === "pay_link" || s.cancelAtPeriodEnd ? "renew" : "current";
  const current = b.plans.find((p) => p.id === s.plan.id);
  if (!current || !s.cycle) return "pay";
  return yearlyValue(plan, cycle) > yearlyValue(current, s.cycle) ? "upgrade" : "downgrade";
}

/** The line at the top saying where the team stands. */
export function standingMessage(b: BillingSummary): { kind: "info" | "error" | "success"; text: string } | null {
  const s = b.subscription;
  if (s.state === "trialing") {
    const days = daysUntil(s.trialEndsAt);
    return { kind: "info", text: days <= 1 ? "Your free trial ends today. Choose a plan to keep planning without a break." : `Your free trial ends in ${days} days, on ${billingDate(s.trialEndsAt)}. Paying now doesn't cut it short.` };
  }
  if (s.state === "past_due") return { kind: "error", text: `Your renewal hasn't been paid. Pay by ${billingDate(s.until!)} to keep planning; after that the team becomes read-only.` };
  if (s.state === "read_only") {
    const why = s.reason === "trial_ended" ? "Your free trial has ended" : s.reason === "cancelled" ? "Your subscription has ended" : "Your renewal wasn't paid";
    return { kind: "error", text: `${why}, so the team is read-only: everything is still here, but events can't be planned or run. Choose a plan to carry on.` };
  }
  if (s.cancelAtPeriodEnd) return { kind: "info", text: `Your subscription is cancelled. You keep full access until ${billingDate(s.periodEnd!)}.` };
  return null;
}

/** QR050–QR054: plan, renewal, people used, paying, changing plan, cancelling, and payments. */
export function BillingPage() {
  const { currentTeam } = useAuth();
  const teamId = currentTeam!.id;
  const { summary: b, error } = useBilling(teamId);
  const [cycle, setCycle] = useState<BillingCycle | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("card_auto");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  if (!b) {
    return (
      <AppShell>
        <h1>Billing</h1>
        {error ? <Alert>{error}</Alert> : <Skeleton />}
      </AppShell>
    );
  }

  const s = b.subscription;
  const shownCycle = cycle ?? s.cycle ?? "monthly";
  const canPay = b.canManageBilling && b.paymentsReady && s.plan.id !== "enterprise";
  const message = standingMessage(b);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const pay = (plan: Plan) =>
    run(plan.id, async () => {
      const { link, txRef } = await api<{ link: string; txRef: string }>(`/teams/${teamId}/billing/checkout`, {
        body: { plan: plan.id, cycle: shownCycle, method },
      });
      rememberCheckout(txRef, teamId);
      window.location.assign(link);
    });

  const changeAtRenewal = (plan: Plan) =>
    run(plan.id, async () => {
      const res = await api<BillingSummary & { warning: string | null }>(`/teams/${teamId}/billing/change`, { body: { plan: plan.id, cycle: shownCycle } });
      billingChanged(teamId, res);
      toast.success(`You'll move to ${plan.name} (${shownCycle === "monthly" ? "monthly" : "yearly"}) on ${billingDate(res.subscription.periodEnd!)}.`);
      if (res.warning) toast.warning(res.warning);
    });

  const simple = (key: string, path: string, method: "POST" | "DELETE", done: string) =>
    run(key, async () => {
      const res = await api<BillingSummary>(`/teams/${teamId}/billing/${path}`, { method, body: method === "POST" ? {} : undefined });
      billingChanged(teamId, res);
      setConfirmingCancel(false);
      toast.success(done);
    });

  const usageRatio = b.usage.used / b.usage.limit;
  const priceText = s.priceKobo && s.cycle ? `${naira(s.priceKobo)} ${per(s.cycle)}` : s.plan.id === "trial" ? "Free for 7 days" : "";
  const nextDate = s.state === "trialing" ? s.trialEndsAt : s.periodEnd;

  return (
    <AppShell>
      <div className="page-header">
        <h1>Billing</h1>
      </div>
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {s.plan.id === "enterprise" && <Alert kind="info">This team is covered by your organisation's Enterprise plan, so there's nothing to pay here.</Alert>}
      {!b.canManageBilling && <Alert kind="info">Only Admins can pay or change the plan. You can see where things stand here.</Alert>}
      {b.canManageBilling && !b.paymentsReady && <Alert kind="info">Online payments are being switched on. Please check back soon.</Alert>}
      <Alert>{actionError}</Alert>

      <div className="stat-grid billing-stats">
        <StatCard title="Plan" caption={priceText || " "} value={s.plan.name} />
        <StatCard
          title={s.state === "trialing" ? "Trial ends" : s.cancelAtPeriodEnd ? "Access ends" : "Renews"}
          caption={nextDate ? `${daysUntil(nextDate)} days from now` : " "}
          value={nextDate ? billingDate(nextDate) : "—"}
        />
        <StatCard title="People" caption="Members and invitations waiting" value={b.usage.used} total={b.usage.limit} ratio={usageRatio} />
      </div>

      {s.pending && (
        <Alert kind="info">
          From {billingDate(s.periodEnd!)} you'll be on {s.pending.plan.name} ({s.pending.cycle === "monthly" ? "monthly" : "yearly"}). We'll email a payment link before then.{" "}
          {b.canManageBilling && (
            <button type="button" className="link-button" disabled={busy === "undo"} onClick={() => simple("undo", "change", "DELETE", "Plan change cancelled.")}>
              Keep my current plan
            </button>
          )}
        </Alert>
      )}

      {s.plan.id !== "enterprise" && (
        <section className="settings-section" aria-labelledby="plans-heading">
          <div className="section-head">
            <h2 id="plans-heading">Plans</h2>
            <span className="section-head-grow" />
            <div className="chips" role="radiogroup" aria-label="Billing period">
              {(["monthly", "annual"] as const).map((c) => (
                <label key={c} className={clsx("chip", shownCycle === c && "chip-on")}>
                  <input type="radio" name="cycle" checked={shownCycle === c} onChange={() => setCycle(c)} />
                  {c === "monthly" ? "Monthly" : "Yearly (save 8%)"}
                </label>
              ))}
            </div>
          </div>

          <div className="plan-grid">
            {b.plans.map((plan) => {
              const rel = relation(b, plan, shownCycle);
              const label = {
                pay: `Choose ${plan.name}`,
                current: "Your plan",
                renew: "Pay next renewal now",
                upgrade: `Upgrade to ${plan.name}`,
                downgrade: "Switch at renewal",
              }[rel];
              const tooSmall = b.usage.used > plan.userLimit && rel !== "downgrade";
              return (
                <div key={plan.id} className={clsx("plan-card", s.plan.id === plan.id && s.cycle === shownCycle && "is-current")}>
                  <h3>{plan.name}</h3>
                  <p className="plan-price">
                    {naira(priceFor(plan, shownCycle))} <span>{per(shownCycle)}</span>
                  </p>
                  <p className="muted">Up to {plan.userLimit} people. Guests on your programs don't count.</p>
                  {rel === "upgrade" && <p className="plan-note">Starts straight away. Unused time on your current plan is added on.</p>}
                  {rel === "downgrade" && <p className="plan-note">Takes effect on {billingDate(s.periodEnd!)}.</p>}
                  {tooSmall && <p className="plan-note">This team has {b.usage.used} people, more than this plan allows.</p>}
                  {b.canManageBilling && (
                    <button
                      type="button"
                      className={clsx("button", rel === "current" ? "button-secondary" : "button-primary")}
                      disabled={!canPay || rel === "current" || tooSmall || busy !== null}
                      aria-busy={busy === plan.id}
                      onClick={() => (rel === "downgrade" ? changeAtRenewal(plan) : pay(plan))}
                    >
                      {busy === plan.id ? "Please wait…" : label}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {b.canManageBilling && (
            <fieldset className="pay-method">
              <legend>How would you like to pay?</legend>
              <label className={clsx("pay-option", method === "card_auto" && "is-on")}>
                <input type="radio" name="method" checked={method === "card_auto"} onChange={() => setMethod("card_auto")} />
                <span>
                  <strong>Card, renewing automatically</strong>
                  <small>Your card is charged on each renewal date. Cancel at any time.</small>
                </span>
              </label>
              <label className={clsx("pay-option", method === "pay_link" && "is-on")}>
                <input type="radio" name="method" checked={method === "pay_link"} onChange={() => setMethod("pay_link")} />
                <span>
                  <strong>Bank transfer, USSD or card, each time</strong>
                  <small>We email a payment link a week before each renewal.</small>
                </span>
              </label>
              <p className="field-hint">Payments are handled securely by Flutterwave. Qrono never sees your card details.</p>
            </fieldset>
          )}
        </section>
      )}

      {b.canManageBilling && (s.state === "active" || s.cancelAtPeriodEnd) && s.plan.id !== "enterprise" && (
        <section className="settings-section" aria-labelledby="cancel-heading">
          <div className="section-head">
            <h2 id="cancel-heading">{s.cancelAtPeriodEnd ? "Cancelled" : "Cancel subscription"}</h2>
          </div>
          {s.cancelAtPeriodEnd ? (
            <>
              <p>You keep full access until {billingDate(s.periodEnd!)}. After that the team becomes read-only, and nothing is deleted.</p>
              <button type="button" className="button button-secondary button-auto" disabled={busy !== null} onClick={() => simple("resume", "resume", "POST", "Your subscription will carry on.")}>
                Keep my subscription
              </button>
            </>
          ) : confirmingCancel ? (
            <>
              <p>You'll keep full access until {billingDate(s.periodEnd!)} and won't be charged again. After that the team becomes read-only; nothing is deleted.</p>
              <div className="button-row">
                <button type="button" className="button button-danger button-auto" disabled={busy !== null} onClick={() => simple("cancel", "cancel", "POST", "Your subscription is cancelled.")}>
                  {busy === "cancel" ? "Please wait…" : "Yes, cancel"}
                </button>
                <button type="button" className="button button-secondary button-auto" onClick={() => setConfirmingCancel(false)}>
                  Keep it
                </button>
              </div>
            </>
          ) : (
            <>
              <p>Stop renewing at the end of the period you've paid for.</p>
              <button type="button" className="button button-secondary button-auto" onClick={() => setConfirmingCancel(true)}>
                Cancel subscription
              </button>
            </>
          )}
        </section>
      )}

      {b.canManageBilling && (
        <section className="settings-section" aria-labelledby="payments-heading">
          <div className="section-head">
            <h2 id="payments-heading">Payments</h2>
          </div>
          {b.payments.length === 0 ? (
            <p className="muted">No payments yet. Receipts are emailed to the team's Admins.</p>
          ) : (
            <table className="billing-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {b.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{billingDate(p.paidAt)}</td>
                    <td>
                      {p.plan.name} ({p.cycle === "monthly" ? "monthly" : "yearly"})
                    </td>
                    <td>{naira(p.amountKobo)}{p.status === "refunded" ? " (refunded)" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </AppShell>
  );
}
