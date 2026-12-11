import clsx from "clsx";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  ApiError,
  BASIS_LABEL,
  ROLE_LABEL,
  SHARE_LABEL,
  api,
  monthLabel,
  naira,
  shortDate,
  type CommissionLine,
  type CommissionMonth,
  type CommissionStatement,
} from "../api";
import { useMe } from "../auth";
import { Alert, Empty, SelectField, Shell } from "../components/ui";

/**
 * PRD §12.3, Commission (CRM021–CRM024): each person's monthly statement. City Leads also see
 * their agents'; the Head of Sales sees everyone's, exports them, marks months paid and records refunds.
 */
export function Commission() {
  const { user } = useMe();
  const boss = user.role === "head_of_sales";
  const [params, setParams] = useSearchParams();
  const month = params.get("month") ?? "";
  const [data, setData] = useState<CommissionMonth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [personId, setPersonId] = useState<string>(user.id);

  const load = useCallback(() => {
    setError(null);
    return api<CommissionMonth>(`/commission${month ? `?month=${month}` : ""}`)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load commission."));
  }, [month]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const shown = data?.month ?? month;
  const ended = data ? data.month < data.currentMonth : false;
  const leader = user.role !== "fsa";
  const total = data?.people.reduce((n, p) => n + p.totalKobo, 0) ?? 0;

  const markPaid = async (id: string, name: string, undo = false) => {
    try {
      await api(`/commission/people/${id}/${undo ? "unpaid" : "paid"}`, { body: { month: shown } });
      toast.success(undo ? `${name}'s ${monthLabel(shown)} is no longer marked paid.` : `${name}'s ${monthLabel(shown)} is marked paid.`);
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };

  return (
    <Shell
      title="Commission"
      action={
        leader && data ? (
          <a className="button button-secondary button-small" href={`/api/crm/export/commission.csv?month=${shown}`}>
            Export CSV
          </a>
        ) : undefined
      }
    >
      <p className="muted small">
        Worked out on each payment from January to December 2027, on what Qrono keeps after the payment fee (Paystack's) and VAT. Payouts are made once a month for the month before.
      </p>
      <Alert>{error}</Alert>
      {data && (
        <div className="section-head">
          <SelectField label="Month" value={shown} onChange={(m) => setParams({ month: m }, { replace: true })}>
            {data.months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
                {m === data.currentMonth ? " (so far)" : ""}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      {!data ? (
        !error && <div className="page-loading" aria-busy="true" />
      ) : (
        <>
          {leader && (
            <section className="section">
              <div className="section-head">
                <h2>{boss ? "Everyone" : "You and your agents"}</h2>
                <span className="muted small">Total {naira(total)}</span>
              </div>
              {data.people.length === 0 ? (
                <Empty>No commission in {monthLabel(shown)}.</Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Person</th>
                        <th scope="col" className="num">Earned</th>
                        <th scope="col" className="num hide-narrow">Taken back</th>
                        <th scope="col" className="num">Total</th>
                        <th scope="col">Paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.people.map((p) => (
                        <tr key={p.id} className={clsx(personId === p.id && "is-selected")}>
                          <th scope="row">
                            <button type="button" className="link-button" onClick={() => setPersonId(p.id)} aria-pressed={personId === p.id}>
                              {p.name}
                            </button>
                            <small>
                              {ROLE_LABEL[p.role]}
                              {p.status === "deactivated" ? " · left" : ""}
                            </small>
                          </th>
                          <td className="num">{naira(p.earnedKobo)}</td>
                          <td className="num hide-narrow">{p.clawbackKobo ? naira(p.clawbackKobo) : "—"}</td>
                          <td className="num">
                            <strong>{naira(p.totalKobo)}</strong>
                          </td>
                          <td>
                            {p.paid ? (
                              <>
                                {shortDate(p.paid.at)}
                                {boss && (
                                  <button type="button" className="link-button small" onClick={() => markPaid(p.id, p.name, true)}>
                                    {" "}Undo
                                  </button>
                                )}
                              </>
                            ) : !ended ? (
                              <span className="muted">Month not over</span>
                            ) : boss && p.lines > 0 ? (
                              <button type="button" className="button button-secondary button-small" onClick={() => markPaid(p.id, p.name)}>
                                Mark paid
                              </button>
                            ) : (
                              <span className="muted">Not yet</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          <Statement key={`${personId}-${shown}`} personId={personId} month={shown} canRefund={boss} onChange={load} />
        </>
      )}
    </Shell>
  );
}

function Statement({ personId, month, canRefund, onChange }: { personId: string; month: string; canRefund: boolean; onChange: () => void }) {
  const { user } = useMe();
  const [data, setData] = useState<CommissionStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<CommissionStatement>(`/commission/people/${personId}?month=${month}`)
        .then(setData)
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the statement.")),
    [personId, month],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <div className="page-loading" aria-busy="true" />;
  const own = data.person.id === user.id;
  return (
    <section className="section">
      <div className="section-head">
        <h2>{own ? "Your statement" : `${data.person.name}'s statement`}: {monthLabel(month)}</h2>
      </div>
      <div className="stat-row">
        <div className="stat">
          <span className="n">{naira(data.totalKobo)}</span>
          {own ? "You earned" : "Earned"}
        </div>
        <div className="stat">
          <span className="n">{data.lines.filter((l) => l.kind === "earned").length}</span>
          Payments
        </div>
        <div className="stat">
          <span className="n">{data.paid ? shortDate(data.paid.at) : "—"}</span>
          {data.paid ? `Marked paid by ${data.paid.by}` : "Not paid yet"}
        </div>
      </div>
      {data.lines.length === 0 ? (
        <Empty>No commission in {monthLabel(month)}.</Empty>
      ) : (
        <ul className="list" style={{ marginTop: 12 }}>
          {data.lines.map((l) => (
            <Line
              key={l.id}
              line={l}
              canRefund={canRefund}
              onRefunded={() => {
                void load();
                onChange();
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Line({ line: l, canRefund, onRefunded }: { line: CommissionLine; canRefund: boolean; onRefunded: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const refund = async () => {
    setBusy(true);
    try {
      const res = await api<{ month: string }>(`/payments/${l.payment.id}/refund`, { body: {} });
      toast.success(`Refund recorded. Commission on it is taken back in ${monthLabel(res.month)}.`);
      onRefunded();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  const church = l.church.prospectId ? <Link to={`/prospects/${l.church.prospectId}`}>{l.church.name}</Link> : l.church.name;
  return (
    <li className="row">
      <span className="row-main">
        <strong>{church}</strong>
        <span className="muted">
          {l.kind === "clawback" ? `Refund of the ${shortDate(l.payment.paidAt)} payment, taken back` : `Paid ${shortDate(l.payment.paidAt)}`} · {BASIS_LABEL[l.basis]} · {SHARE_LABEL[l.share]}
        </span>
        <span className="muted small">
          {naira(l.payment.amountKobo)} paid{l.payment.feeKobo ? `, ${naira(l.payment.feeKobo)} fee` : ""} · {naira(l.netKobo)} after fee and VAT × {l.rateBp / 100}%
        </span>
        {canRefund && l.kind === "earned" && !l.payment.refundedAt && (
          <span className="line-action">
            {confirming ? (
              <>
                <button type="button" className="button button-danger button-small" disabled={busy} onClick={refund}>
                  Yes, it was refunded
                </button>{" "}
                <button type="button" className="button button-secondary button-small" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="link-button small" onClick={() => setConfirming(true)}>
                Record a refund made in Paystack
              </button>
            )}
          </span>
        )}
        {l.kind === "earned" && l.payment.refundedAt && <span className="muted small">Refunded {shortDate(l.payment.refundedAt)}</span>}
      </span>
      <strong className={clsx("num", l.amountKobo < 0 && "negative")}>{naira(l.amountKobo)}</strong>
    </li>
  );
}
