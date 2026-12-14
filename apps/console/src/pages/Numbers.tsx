import { useState } from "react";
import { Alert, Loading, Shell, day, naira } from "../components";
import { useLoad } from "../load";

interface NumbersData {
  asOf: string;
  recurring: { monthlyKobo: number; payingTeams: number; byPlan: Record<string, number>; pastDue: number };
  trialConversion: { ended: number; paid: number };
  cancelling: number;
  lapsed: number;
  weeks: { week: string; signups: number; viaAgents: number; firstPayments: number }[];
  months: { month: string; totalKobo: number; payments: number }[];
  pipeline: { date: string; byStage: Record<string, number> } | null;
}

/** Bars: one teal (validated against the card surface), 4px rounded ends on the baseline. */
const BAR = "#1fb5a1";

/** A single-series bar chart with a hover readout, and the numbers as a table underneath. */
function Bars({ title, rows, format = String }: { title: string; rows: { label: string; value: number; detail?: string }[]; format?: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560;
  const H = 180;
  const pad = { top: 12, bottom: 26, left: 8, right: 8 };
  const max = Math.max(1, ...rows.map((r) => r.value));
  const step = (W - pad.left - pad.right) / Math.max(1, rows.length);
  const barW = Math.max(6, Math.min(36, step - 6));
  const y = (v: number) => pad.top + (H - pad.top - pad.bottom) * (1 - v / max);
  const shown = hover ?? rows.length - 1;
  return (
    <section className="card">
      <div className="chart-head">
        <h2>{title}</h2>
        {rows[shown] && (
          <span className="small">
            <b>{format(rows[shown]!.value)}</b> <span className="muted">{rows[shown]!.detail ?? rows[shown]!.label}</span>
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`${title}: ${rows.map((r) => `${r.label} ${format(r.value)}`).join(", ")}`} onMouseLeave={() => setHover(null)}>
        <line x1={pad.left} x2={W - pad.right} y1={H - pad.bottom} y2={H - pad.bottom} stroke="#23252d" />
        {rows.map((r, i) => {
          const cx = pad.left + step * i + step / 2;
          const top = y(r.value);
          const h = H - pad.bottom - top;
          const x = cx - barW / 2;
          const rr = Math.min(4, h, barW / 2);
          return (
            <g key={r.label} onMouseEnter={() => setHover(i)}>
              <rect x={pad.left + step * i} y={pad.top} width={step} height={H - pad.top - pad.bottom} fill="transparent" />
              {r.value > 0 && (
                <path
                  d={`M${x},${H - pad.bottom} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + barW - rr} Q${x + barW},${top} ${x + barW},${top + rr} V${H - pad.bottom} Z`}
                  fill={BAR}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              )}
              {(i % Math.ceil(rows.length / 6) === 0 || i === rows.length - 1) && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="#8e9099">
                  {r.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <details>
        <summary className="small">Show as a table</summary>
        <table className="table">
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.detail ?? r.label}</td>
                <td><b>{format(r.value)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

const STAGE: Record<string, string> = { lead: "Leads", trial: "On trial", paid: "Paying", lost: "Lost", cancelled: "Cancelled", churned: "Stopped paying" };

export function Numbers() {
  const { data, error } = useLoad<NumbersData>("/numbers");
  const conv = data && data.trialConversion.ended ? Math.round((100 * data.trialConversion.paid) / data.trialConversion.ended) : null;
  const short = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const month = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  return (
    <Shell crumbs="Numbers">
      <h1>Numbers</h1>
      <p className="muted lede">How Qrono is doing, worked out live from accounts and payments{data && <> (as of {day(data.asOf)})</>}.</p>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="stats">
            <div className="card stat">
              <div className="stat-k">Monthly recurring revenue</div>
              <div className="stat-v">{naira(data.recurring.monthlyKobo)}</div>
              <div className="k">Yearly plans counted as a twelfth</div>
            </div>
            <div className="card stat">
              <div className="stat-k">Paying teams</div>
              <div className="stat-v">{data.recurring.payingTeams}</div>
              <div className="k">
                {Object.entries(data.recurring.byPlan)
                  .map(([p, n]) => `${n} ${p}`)
                  .join(" · ") || "None yet"}
              </div>
            </div>
            <div className="card stat">
              <div className="stat-k">Trials that became paying</div>
              <div className="stat-v">{conv === null ? "—" : `${conv}%`}</div>
              <div className="k">
                {data.trialConversion.paid} of {data.trialConversion.ended} self sign-up trials ended in the last 90 days
              </div>
            </div>
            <div className="card stat">
              <div className="stat-k">Leaving</div>
              <div className="stat-v">{data.cancelling + data.lapsed}</div>
              <div className="k">
                {data.cancelling} cancelled, ending at renewal · {data.lapsed} paid before, now read-only · {data.recurring.pastDue} payment due
              </div>
            </div>
          </div>
          <div className="split even">
            <Bars title="New teams a week" rows={data.weeks.map((w) => ({ label: short(w.week), value: w.signups, detail: `week of ${short(w.week)}${w.viaAgents ? `, ${w.viaAgents} set up by agents` : ""}` }))} />
            <Bars title="Teams paying for the first time, a week" rows={data.weeks.map((w) => ({ label: short(w.week), value: w.firstPayments, detail: `week of ${short(w.week)}` }))} />
            <Bars title="Money in a month" rows={data.months.map((m) => ({ label: month(m.month).split(" ")[0]!, value: m.totalKobo, detail: `${month(m.month)}, ${m.payments} ${m.payments === 1 ? "payment" : "payments"}` }))} format={naira} />
            <section className="card">
              <h2>Sales pipeline</h2>
              {data.pipeline ? (
                <>
                  <table className="table">
                    <tbody>
                      {Object.entries(data.pipeline.byStage).map(([stage, n]) => (
                        <tr key={stage}>
                          <td>{STAGE[stage] ?? stage}</td>
                          <td><b>{n}</b></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="k">From the CRM's nightly snapshot, {day(data.pipeline.date)}.</p>
                </>
              ) : (
                <p className="empty">No CRM snapshot yet. It's taken each night.</p>
              )}
            </section>
          </div>
        </>
      )}
    </Shell>
  );
}
