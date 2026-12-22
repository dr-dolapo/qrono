import { useState } from "react";
import { Link } from "react-router";
import { api, when } from "../api";
import { ActionDialog, Alert, Loading, Pill, Shell, day, naira } from "../components";
import { useLoad, useToast } from "../load";

interface PaymentsData {
  summary: { weekTotalKobo: number; weekCount: number; weekFeesKobo: number; monthlyRecurringKobo: number; payingTeams: number; pastDue: number };
  attention: (
    | { kind: "webhook"; reference: string | null; outcome: string; at: string; eventType: string }
    | { kind: "pending"; reference: string; amountKobo: number; method: string; at: string; team: { id: string; name: string } }
  )[];
  payments: { id: string; amountKobo: number; feeKobo: number; kind: string | null; plan: string; cycle: string; paidAt: string; reference: string | null; refundedAt: string | null; team: { id: string; name: string } | null; enterprise: string | null }[];
  webhooks: { id: string; provider: string; type: string; reference: string | null; outcome: string | null; at: string }[];
  configured: boolean;
}

const OUTCOME: Record<string, string> = {
  applied: "Applied",
  duplicate: "Already applied",
  ignored: "Not needed",
  pending: "Still pending",
  not_successful: "Payment failed",
  wrong_currency: "Wrong currency",
  underpaid: "Paid too little",
  unmatched: "No matching checkout",
  unprocessed: "Not processed",
  card_renewal_stopped: "Card renewal stopped",
};
const OUTCOME_TONE = (o: string | null) => (o === "applied" || o === "duplicate" ? "ok" : o === "ignored" || o === "card_renewal_stopped" || o === "pending" ? "plain" : "bad");

export function Payments() {
  const { data, error, reload } = useLoad<PaymentsData>("/payments");
  const [recheck, setRecheck] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [toast, setToast] = useToast();
  return (
    <Shell crumbs="Payments">
      <h1>Payments</h1>
      <p className="muted lede">Money in through Paystack, and anything that needs a look. Refunds are made in Paystack and recorded from the CRM.</p>
      <Alert>{error}</Alert>
      {data && !data.configured && <Alert kind="info">Paystack isn't switched on here, so payments can't be re-checked.</Alert>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="stats">
            <div className="card stat">
              <div className="stat-k">Last 7 days</div>
              <div className="stat-v">{naira(data.summary.weekTotalKobo)}</div>
              <div className="k">{data.summary.weekCount} payments · {naira(data.summary.weekFeesKobo)} in fees</div>
            </div>
            <div className="card stat">
              <div className="stat-k">Monthly recurring</div>
              <div className="stat-v">{naira(data.summary.monthlyRecurringKobo)}</div>
              <div className="k">Yearly plans counted as a twelfth</div>
            </div>
            <div className="card stat">
              <div className="stat-k">Paying teams</div>
              <div className="stat-v">{data.summary.payingTeams}</div>
              <div className="k">{data.summary.pastDue ? `${data.summary.pastDue} with payment due` : "None overdue"}</div>
            </div>
            <div className="card stat">
              <div className="stat-k">Needs a look</div>
              <div className="stat-v">{data.attention.length}</div>
              <div className="k">Unmatched, underpaid or unfinished</div>
            </div>
          </div>

          <section className="card" style={{ marginBottom: 16 }}>
            <h2>Needs a look</h2>
            {data.attention.length === 0 ? (
              <p className="empty">Nothing. Every payment in the last two weeks was applied.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>When</th><th>What</th><th>Team</th><th>Reference</th><th /></tr>
                </thead>
                <tbody>
                  {data.attention.map((a, i) => (
                    <tr key={i}>
                      <td className="nowrap">{when(a.at)}</td>
                      <td>
                        {a.kind === "pending" ? (
                          <>
                            <b>{naira(a.amountKobo)}</b> checkout not finished
                          </>
                        ) : (
                          <Pill tone="bad">{OUTCOME[a.outcome] ?? a.outcome}</Pill>
                        )}
                      </td>
                      <td>{a.kind === "pending" ? <Link to={`/teams/${a.team.id}`}>{a.team.name}</Link> : "—"}</td>
                      <td className="mono">{a.reference ?? "—"}</td>
                      <td>
                        {a.reference && data.configured && (
                          <button type="button" className="button small" onClick={() => setRecheck(a.reference)}>
                            Re-check with Paystack
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {data.configured && (
              <form
                className="row"
                style={{ marginTop: 14 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reference.trim()) setRecheck(reference.trim());
                }}
              >
                <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Paystack reference from a customer's receipt" aria-label="Paystack reference" style={{ flex: 1, minWidth: 240 }} />
                <button type="submit" className="button" disabled={!reference.trim()}>
                  Re-check a reference
                </button>
              </form>
            )}
          </section>

          <div className="split">
            <section className="card">
              <h2>Recent payments</h2>
              {data.payments.length === 0 ? (
                <p className="empty">No payments yet.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr><th>Date</th><th>Amount</th><th>Team</th><th>Plan</th><th /></tr>
                  </thead>
                  <tbody>
                    {data.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="nowrap">{day(p.paidAt)}</td>
                        <td><b>{naira(p.amountKobo)}</b></td>
                        <td>{p.team ? <Link to={`/teams/${p.team.id}`}>{p.team.name}</Link> : p.enterprise ?? "—"}</td>
                        <td>{p.plan} {p.cycle}</td>
                        <td>{p.refundedAt ? <Pill tone="bad">Refunded</Pill> : <Pill tone="ok">Paid</Pill>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section className="card">
              <h2>Messages from Paystack</h2>
              {data.webhooks.length === 0 ? (
                <p className="empty">None received yet.</p>
              ) : (
                <table className="table">
                  <tbody>
                    {data.webhooks.map((w) => (
                      <tr key={w.id}>
                        <td className="nowrap">{when(w.at)}</td>
                        <td className="mono">{w.type}</td>
                        <td><Pill tone={OUTCOME_TONE(w.outcome)}>{OUTCOME[w.outcome ?? "unprocessed"] ?? w.outcome}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
      {recheck && (
        <ActionDialog
          title="Re-check this payment with Paystack?"
          intro={
            <>
              Asks Paystack about <span className="mono">{recheck}</span>. If it was paid, the team gets what they paid for, once.
            </>
          }
          confirm="Re-check"
          run={(reason) => api<{ outcome: string }>("/payments/recheck", { body: { reference: recheck, reason } })}
          onClose={() => setRecheck(null)}
          onDone={(r) => {
            setRecheck(null);
            setReference("");
            setToast(`Paystack: ${OUTCOME[(r as { outcome: string }).outcome] ?? (r as { outcome: string }).outcome}`);
            void reload();
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}
