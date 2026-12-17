import clsx from "clsx";
import { useState } from "react";
import { toast } from "sonner";
import { ApiError, api, naira, type BillingCycle, type BillingSummary, type PaymentMethod } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { Skeleton } from "../../components/Skeleton";
import { Icon } from "../../components/Icon";
import { StatCard } from "../../components/StatCard";
import { billingChanged, billingDate, daysUntil, rememberCheckout, useBilling } from "../../billing";

type Plan = BillingSummary["plans"][number];
const yearlyValue = (p: Plan, cycle: BillingCycle) => (cycle === "annual" ? p.annualKobo : p.monthlyKobo * 12);
const per = (cycle: BillingCycle) => (cycle === "monthly" ? "a month" : "a year");

const PLAN_FOR: Record<Plan["id"], string> = { starter: "For a small planning team", standard: "For a full ministry team" };

/** What each card lists. Every plan has every feature; Standard adds room. */
const FEATURES: Record<Plan["id"], { text: string; hint?: string }[]> = {
  starter: [
    { text: "Events and programs" },
    { text: "Approval before every event" },
    { text: "Live controls and the live screen" },
    { text: "Team chat and broadcasts" },
    { text: "iPhone and Android app" },
  ],
  standard: [{ text: "Room for 12 team members: Admins, Planners and Members" }],
};

/** Who doesn't count toward a plan: shown under the plans. */
const GUESTS = "Guests are the speakers, ministers, hosts and crew on your programs who aren't on your team. They get a personal link by email, with no app or account needed.";

/** Team members the plan allows, beside the promise that guests are unlimited on every plan. */
function Counts({ team, unit = "team members" }: { team: number; unit?: string }) {
  return (
    <div className="price-counts">
      <div>
        <b>{team}</b>
        <span>{unit}</span>
      </div>
      <div className="price-counts-guests">
        <b>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M7 8.5c-2 0-3.5 1.6-3.5 3.5S5 15.5 7 15.5c3.5 0 6.5-7 10-7 2 0 3.5 1.6 3.5 3.5S19 15.5 17 15.5c-3.5 0-6.5-7-10-7z" />
          </svg>
          Unlimited
        </b>
        <span>guests, free</span>
      </div>
    </div>
  );
}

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

/**
 * QR050–QR054: the plans (laid out like a pricing page, with a people counter that points to
 * the plan that fits), how to pay, the team's plan, renewal and people used, cancelling, and payments.
 */
export function BillingPage() {
  const { currentTeam } = useAuth();
  const teamId = currentTeam!.id;
  const { summary: b, error } = useBilling(teamId);
  const [cycle, setCycle] = useState<BillingCycle | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("card_auto");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // "How many people plan and run your events?": starts at the team's own count.
  const [peopleChoice, setPeopleChoice] = useState<number | null>(null);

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
  const people = peopleChoice ?? Math.max(1, b.usage.used);
  const setPeople = (n: number) => setPeopleChoice(Math.min(99, Math.max(1, n)));
  // The plan that fits that many people; none past 12 (Enterprise is for 20 campuses or more).
  const recommended = b.plans.filter((p) => p.userLimit >= people).sort((x, y) => x.userLimit - y.userLimit)[0]?.id ?? null;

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
        <section className="pricing" aria-label="Plans">
          <div className="pricing-hero">
            <div className="people-counter">
              <span id="people-count-label">How many people plan and run your events?</span>
              <div className="people-counter-controls">
                <button type="button" aria-label="Fewer people" disabled={people <= 1} onClick={() => setPeople(people - 1)}>
                  −
                </button>
                <output aria-labelledby="people-count-label" aria-live="polite">{people}</output>
                <button type="button" aria-label="More people" disabled={people >= 99} onClick={() => setPeople(people + 1)}>
                  +
                </button>
              </div>
            </div>
            <div className="cycle-switch" role="radiogroup" aria-label="Billing period">
              {(["monthly", "annual"] as const).map((c) => (
                <label key={c} className={clsx(shownCycle === c && "is-on")}>
                  <input type="radio" name="cycle" checked={shownCycle === c} onChange={() => setCycle(c)} />
                  {c === "monthly" ? "Monthly" : "Yearly"}
                </label>
              ))}
            </div>
            <p className="cycle-save">
              <b>Save 8%</b> with a yearly plan
            </p>
          </div>

          <div className="price-grid">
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
              const isRec = recommended === plan.id;
              const monthlyEquivalent = shownCycle === "monthly" ? plan.monthlyKobo : Math.round(plan.annualKobo / 1200) * 100;
              return (
                <div key={plan.id} className={clsx("price-card", isRec && "is-rec", people > plan.userLimit && "is-dim", s.plan.id === plan.id && s.cycle === shownCycle && "is-current")}>
                  <div className="price-card-head">
                    <h3>
                      {plan.name}
                      {isRec && <span className="price-badge">Right for {people} people</span>}
                    </h3>
                    <p>{PLAN_FOR[plan.id]}</p>
                  </div>
                  <div>
                    <p className="price-amount">
                      {naira(monthlyEquivalent)}
                      <span>a month</span>
                    </p>
                    <p className="price-billed">{shownCycle === "monthly" ? "Billed monthly" : `${naira(plan.annualKobo)} billed yearly`}</p>
                  </div>
                  <Counts team={plan.userLimit} />
                  <div className="price-cta">
                    {b.canManageBilling && (
                      <button
                        type="button"
                        className={clsx("price-button", isRec && rel !== "current" && "is-filled")}
                        disabled={!canPay || rel === "current" || tooSmall || busy !== null}
                        aria-busy={busy === plan.id}
                        onClick={() => (rel === "downgrade" ? changeAtRenewal(plan) : pay(plan))}
                      >
                        {busy === plan.id ? "Please wait…" : label}
                      </button>
                    )}
                    {rel === "upgrade" && <span>Starts straight away. Unused time on your current plan is added on.</span>}
                    {rel === "downgrade" && <span>Takes effect on {billingDate(s.periodEnd!)}.</span>}
                    {tooSmall && <span className="tone-warn-text">This team has {b.usage.used} people, more than this plan allows.</span>}
                  </div>
                  <ul className="price-features">
                    {plan.id === "standard" && <li className="price-features-lead">Everything in Starter, plus</li>}
                    {FEATURES[plan.id].map((f) => (
                      <li key={f.text}>
                        <Icon name="check" />
                        <span className={clsx(f.hint && "has-hint")} title={f.hint}>
                          {f.text}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <div className="price-card">
              <div className="price-card-head">
                <h3>Enterprise</h3>
                <p>For denominations with many parishes</p>
              </div>
              <div>
                <p className="price-amount">Custom</p>
                <p className="price-billed">Yearly, per campus</p>
              </div>
              <Counts team={20} unit="team members per campus" />
              <div className="price-cta">
                <a className="price-button" href="mailto:support@qrono.co.uk?subject=Qrono%20Enterprise">
                  Talk to us
                </a>
                <span>20 campuses or more</span>
              </div>
              <ul className="price-features">
                <li className="price-features-lead">Everything in Standard, plus</li>
                <li><Icon name="check" /><span>A team for every campus</span></li>
                <li><Icon name="check" /><span>Set up for you by our team</span></li>
                <li><Icon name="check" /><span>One yearly invoice for every campus</span></li>
                <li><Icon name="check" /><span>Head office overview <span className="soon-chip">Soon</span></span></li>
              </ul>
            </div>
          </div>

          <p className="price-guests-note">{GUESTS}</p>

          {people > 12 && (
            <Alert kind="info">
              Standard holds 12 people and Enterprise starts at 20 campuses. A single church with {people} people needs a plan in between:{" "}
              <a href="mailto:support@qrono.co.uk?subject=Qrono%20for%20a%20bigger%20team">talk to us</a>.
            </Alert>
          )}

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
              <p className="field-hint">Payments are handled securely by Paystack. Qrono never sees your card details.</p>
            </fieldset>
          )}
        </section>
      )}

      <section className="settings-section" aria-labelledby="your-plan-heading">
        <div className="section-head">
          <h2 id="your-plan-heading">Your plan</h2>
        </div>
        <div className="stat-grid billing-stats">
        <StatCard title="Plan" caption={priceText || " "} value={s.plan.name} />
        <StatCard
          title={s.state === "trialing" ? "Trial ends" : s.cancelAtPeriodEnd ? "Access ends" : "Renews"}
          caption={nextDate ? `${daysUntil(nextDate)} days from now` : " "}
          value={nextDate ? billingDate(nextDate) : "—"}
        />
        <StatCard title="People" caption="Members and invitations waiting" value={b.usage.used} total={b.usage.limit} ratio={usageRatio} />
      </div>

      </section>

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
