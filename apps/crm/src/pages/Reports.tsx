import clsx from "clsx";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, ROLE_LABEL, STAGES, STAGE_LABEL, api, naira, relative, type Report } from "../api";
import { useMe } from "../auth";
import { Alert, Shell } from "../components/ui";

const LAGOS = 60 * 60 * 1000;
const day = (ms: number) => new Date(ms + LAGOS).toISOString().slice(0, 10);

/** The date ranges people usually want. */
function presets() {
  const now = Date.now();
  const today = day(now);
  const d = new Date(now + LAGOS);
  const lastMonthStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const lastMonthEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).toISOString().slice(0, 10);
  return [
    { id: "month", label: "This month", from: `${today.slice(0, 8)}01`, to: today },
    { id: "last", label: "Last month", from: lastMonthStart, to: lastMonthEnd },
    { id: "30", label: "Last 30 days", from: day(now - 29 * 86_400_000), to: today },
    { id: "year", label: "This year", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
}

const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short" });

/** PRD §12.7: the City Lead and Head of Sales view. */
export function Reports() {
  const { user } = useMe();
  const ranges = presets();
  const [rangeId, setRangeId] = useState("month");
  const range = ranges.find((r) => r.id === rangeId)!;
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    api<Report>(`/report?from=${range.from}&to=${range.to}`)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the report."));
  }, [range.from, range.to]);

  const maxMonth = Math.max(1, ...(data?.revenueByMonth.map((m) => m.revenueKobo) ?? [1]));
  const qs = `from=${range.from}&to=${range.to}`;
  const total = (k: "leadsAdded" | "visitsAndCalls" | "trialsStarted" | "newPaying" | "revenueKobo") => data?.people.reduce((n, p) => n + p[k], 0) ?? 0;

  return (
    <Shell title={user.role === "head_of_sales" ? "Reports: everyone" : "Reports: my team"}>
      <div className="chips" role="group" aria-label="Period">
        {ranges.map((r) => (
          <button key={r.id} type="button" className={clsx("chip", rangeId === r.id && "chip-on")} onClick={() => setRangeId(r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      <Alert>{error}</Alert>
      {!data ? (
        <div className="page-loading" aria-busy="true" />
      ) : (
        <>
          <section className="section">
            <h2>Pipeline now</h2>
            <div className="stage-grid">
              {STAGES.map((s) => {
                const diff = data.weekAgo ? data.totals[s] - data.weekAgo[s] : null;
                return (
                  <Link key={s} to={`/prospects?stage=${s}&owner=all`} className={`stage-tile tile-${s}`}>
                    <span className="n">{data.totals[s]}</span>
                    <span>
                      {STAGE_LABEL[s]}
                      {diff ? <em className={diff > 0 ? "up" : "down"}> {diff > 0 ? `+${diff}` : diff} this week</em> : null}
                    </span>
                  </Link>
                );
              })}
            </div>
            <p className="small muted">
              {data.unassigned} unassigned · <Link to="/pool">see the pool</Link>
            </p>
          </section>

          <section className="section">
            <h2>{range.label}</h2>
            <div className="stat-row">
              <div className="stat"><span className="n">{naira(total("revenueKobo"))}</span><span>Credited revenue</span></div>
              <div className="stat"><span className="n">{total("trialsStarted")}</span><span>Trials started</span></div>
              <div className="stat"><span className="n">{total("newPaying")}</span><span>Became paying</span></div>
              <div className="stat"><span className="n">{total("leadsAdded")}</span><span>Leads added</span></div>
              <div className="stat"><span className="n">{total("visitsAndCalls")}</span><span>Visits and calls</span></div>
            </div>
          </section>

          {data.claims.length > 0 && (
            <section className="section">
              <h2>Claims waiting</h2>
              <ul className="list">
                {data.claims.map((c) => (
                  <li key={c.id}>
                    <Link to="/claims" className="row">
                      <span className="row-main">
                        <strong>{c.team}</strong>
                        <span className="muted">Claimed by {c.claimant}</span>
                      </span>
                      <span className={clsx("due", c.ageDays > 7 && "overdue")}>{c.ageDays === 0 ? "Today" : `${c.ageDays} days`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="section">
            <div className="section-head">
              <h2>People</h2>
              <a className="button button-secondary button-small" href={`/api/crm/export/team.csv?${qs}`}>
                Download CSV
              </a>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Leads</th>
                    <th scope="col">Visits</th>
                    <th scope="col">Trials</th>
                    <th scope="col">Paying</th>
                    <th scope="col">Revenue</th>
                    <th scope="col">Now in trial</th>
                    <th scope="col">Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.people]
                    .sort((a, b) => b.revenueKobo - a.revenueKobo || b.trialsStarted - a.trialsStarted)
                    .map((p) => (
                      <tr key={p.id} className={p.status === "deactivated" ? "is-off" : undefined}>
                        <th scope="row">
                          {p.name}
                          <small>{ROLE_LABEL[p.role]}</small>
                        </th>
                        <td>{p.leadsAdded}</td>
                        <td>{p.visitsAndCalls}</td>
                        <td>{p.trialsStarted}</td>
                        <td>{p.newPaying}</td>
                        <td>{naira(p.revenueKobo)}</td>
                        <td>{p.counts.trial}</td>
                        <td className={p.quiet ? "warn" : undefined}>{p.lastActiveAt ? relative(p.lastActiveAt) : "Never"}{p.quiet ? " ⚠" : ""}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">⚠ Agents with nothing logged for 7 days.</p>
          </section>

          {data.byCity.length > 0 && (
            <section className="section">
              <h2>By city</h2>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">City</th>
                      <th scope="col">City Lead</th>
                      {STAGES.slice(0, 3).map((s) => (
                        <th key={s} scope="col">{STAGE_LABEL[s]}</th>
                      ))}
                      <th scope="col">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byCity.map((c) => (
                      <tr key={c.id}>
                        <th scope="row">
                          {c.name}
                          <small>{c.state}</small>
                        </th>
                        <td>{c.cityLead ?? "—"}</td>
                        {STAGES.slice(0, 3).map((s) => (
                          <td key={s}>{c.counts[s]}</td>
                        ))}
                        <td>{naira(c.revenueKobo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="section">
            <h2>Credited revenue by month</h2>
            <div className="bars" role="list">
              {data.revenueByMonth.map((m) => (
                <div key={m.month} className="bar" role="listitem" aria-label={`${monthName(m.month)}: ${naira(m.revenueKobo)}`}>
                  <span className="bar-value">{m.revenueKobo ? naira(m.revenueKobo) : ""}</span>
                  <span className="bar-fill" style={{ height: `${Math.max(2, (m.revenueKobo / maxMonth) * 100)}%` }} />
                  <span className="bar-label">{monthName(m.month)}</span>
                </div>
              ))}
            </div>
          </section>

          <a className="button button-secondary" href="/api/crm/export/prospects.csv">
            Download all prospects (CSV)
          </a>
        </>
      )}
    </Shell>
  );
}
