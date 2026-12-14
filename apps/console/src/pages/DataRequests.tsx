import { Link } from "react-router";
import { Alert, Loading, Pill, Shell, day, relative } from "../components";
import { useLoad } from "../load";

interface Request {
  id: string;
  kind: "export" | "deletion";
  user: { id: string; name: string | null; email: string; deleted: boolean };
  askedVia: string;
  status: "waiting" | "done" | "cancelled";
  note: string | null;
  createdAt: string;
  dueBy: string;
  completedAt: string | null;
  by: string | null;
}

export function DataRequests() {
  const { data, error } = useLoad<{ requests: Request[] }>("/data-requests");
  const waiting = data?.requests.filter((r) => r.status === "waiting") ?? [];
  return (
    <Shell crumbs="Data requests">
      <h1>Data requests</h1>
      <p className="muted lede">
        People asking for a copy of their data, or for their account to be deleted (Nigeria Data Protection Act). Answer within 30 days. Start one from the person's page.
      </p>
      <Alert>{error}</Alert>
      {waiting.length > 0 && <Alert kind="info">{waiting.length} waiting. A deletion waits while the person is the last Admin of a team with other people.</Alert>}
      {!data && !error && <Loading />}
      {data && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th>Asked</th><th>Person</th><th>What</th><th>How they asked</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data.requests.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{day(r.createdAt)}</td>
                  <td>
                    {r.user.deleted ? <b>{r.user.email}</b> : <Link to={`/users/${r.user.id}`}>{r.user.name}</Link>}
                    {!r.user.deleted && <div className="muted small">{r.user.email}</div>}
                  </td>
                  <td>{r.kind === "export" ? "Copy of their data" : "Delete account"}</td>
                  <td className="muted">{r.askedVia}</td>
                  <td>
                    {r.status === "done" ? (
                      <Pill tone="ok">Done {day(r.completedAt)}</Pill>
                    ) : r.status === "cancelled" ? (
                      <Pill>Cancelled</Pill>
                    ) : (
                      <>
                        <Pill tone="warn">Waiting · due {relative(r.dueBy)}</Pill>
                        {r.note && <div className="muted small">{r.note}</div>}
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {data.requests.length === 0 && <tr><td colSpan={5} className="muted">No requests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
