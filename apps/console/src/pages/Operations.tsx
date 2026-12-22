import { useState } from "react";
import { Link } from "react-router";
import { api, when } from "../api";
import { ActionDialog, Alert, Loading, Pill, Shell, relative } from "../components";
import { useLoad, useToast } from "../load";

interface OpsData {
  stuckEvents: { id: string; name: string; startAt: string; endAt: string; team: { id: string; name: string }; lastActivityAt: string | null }[];
  jobs: { name: string; startedAt: string | null; finishedAt: string | null; ok: boolean | null; error: string | null; result: unknown }[];
  webhookProblemsToday: number;
}

export function Operations() {
  const { data, error, reload } = useLoad<OpsData>("/operations");
  const [ending, setEnding] = useState<OpsData["stuckEvents"][number] | null>(null);
  const [toast, setToast] = useToast();
  return (
    <Shell crumbs="Operations">
      <h1>Operations</h1>
      <p className="muted lede">Live events that look stuck, and the background jobs that run every 5 minutes.</p>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <div className="stack">
          {data.webhookProblemsToday > 0 && (
            <Alert kind="info">
              {data.webhookProblemsToday} Paystack {data.webhookProblemsToday === 1 ? "message" : "messages"} in the last day need a look. <Link to="/payments">Open Payments</Link>
            </Alert>
          )}
          <section className="card">
            <h2>Still live an hour after their end</h2>
            {data.stuckEvents.length === 0 ? (
              <p className="empty">None. Every live event is within its time.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>Event</th><th>Team</th><th>Should have ended</th><th>Last moved on</th><th /></tr>
                </thead>
                <tbody>
                  {data.stuckEvents.map((e) => (
                    <tr key={e.id}>
                      <td><b>{e.name}</b></td>
                      <td><Link to={`/teams/${e.team.id}`}>{e.team.name}</Link></td>
                      <td className="nowrap">{when(e.endAt)}</td>
                      <td className="nowrap">{e.lastActivityAt ? when(e.lastActivityAt) : "Never"}</td>
                      <td>
                        <button type="button" className="button small" onClick={() => setEnding(e)}>
                          End event
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="card">
            <h2>Background jobs</h2>
            {data.jobs.length === 0 ? (
              <p className="empty">No runs recorded yet. They appear after the next 5-minute run.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>Job</th><th>Last run</th><th>How it went</th><th>Result</th></tr>
                </thead>
                <tbody>
                  {data.jobs.map((j) => (
                    <tr key={j.name}>
                      <td><b>{j.name}</b></td>
                      <td className="nowrap">{j.startedAt ? `${when(j.startedAt)} (${relative(j.startedAt)})` : "—"}</td>
                      <td>{j.ok === null ? <Pill tone="warn">Running or stopped</Pill> : j.ok ? <Pill tone="ok">Fine</Pill> : <Pill tone="bad">Failed</Pill>}</td>
                      <td className="muted">{j.ok === false ? j.error : resultText(j.result)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
      {ending && (
        <ActionDialog
          title={`End “${ending.name}”?`}
          intro={<>Ends it for everyone at {ending.team.name}, as if a Controller pressed End. It moves to past events.</>}
          confirm="End event"
          run={(reason) => api(`/events/${ending.id}/end`, { body: { reason } })}
          onClose={() => setEnding(null)}
          onDone={() => {
            setEnding(null);
            setToast("Event ended");
            void reload();
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}

/** Jobs return how many things they did (emails, notes, rows), or whether they had anything to do. */
function resultText(r: unknown): string {
  if (typeof r === "number") return r === 0 ? "Nothing due" : `${r} done`;
  if (typeof r === "boolean") return r ? "Done" : "Nothing due";
  return "";
}
