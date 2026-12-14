import { Link, useSearchParams } from "react-router";
import { Alert, Loading, Pill, Shell, day, naira } from "../components";
import { useLoad } from "../load";

interface Results {
  teams: { id: string; name: string; city: string | null; createdAt: string }[];
  users: { id: string; name: string; email: string; createdAt: string; deleted: boolean }[];
  events: { id: string; name: string; status: string; startAt: string; team: { id: string; name: string } }[];
  payments: { id: string | null; amountKobo: number; paidAt: string; reference: string | null; team: { id: string; name: string } | null; enterprise: string | null; status: string }[];
}

export function Search() {
  const [params] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const { data, error } = useLoad<Results>(q.length >= 2 ? `/search?q=${encodeURIComponent(q)}` : null);
  const none = data && !data.teams.length && !data.users.length && !data.events.length && !data.payments.length;
  return (
    <Shell crumbs="Search">
      <h1>{q ? `Results for “${q}”` : "Search"}</h1>
      <p className="muted lede">
        {q ? "Teams and events by name, people by name or email, payments by Paystack reference. Searches are recorded." : "Type in the box at the top (or press /). Teams and events by name, people by name or email, payments by Paystack reference."}
      </p>
      <Alert>{error}</Alert>
      {q.length >= 2 && !data && !error && <Loading />}
      {none && <p className="empty">Nothing matches “{q}”. Try part of a name, a full email, or a full reference.</p>}
      {data && !none && (
        <div className="results">
          {data.teams.length > 0 && (
            <section className="card">
              <h2>Teams</h2>
              <table className="table">
                <tbody>
                  {data.teams.map((t) => (
                    <tr key={t.id}>
                      <td><Link to={`/teams/${t.id}`}>{t.name}</Link></td>
                      <td>{t.city ?? "—"}</td>
                      <td className="muted">Signed up {day(t.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {data.users.length > 0 && (
            <section className="card">
              <h2>People</h2>
              <table className="table">
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td><Link to={`/users/${u.id}`}>{u.name || u.email}</Link></td>
                      <td>{u.email}</td>
                      <td className="muted">{u.deleted ? <Pill tone="bad">Deleted</Pill> : `Joined ${day(u.createdAt)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {data.events.length > 0 && (
            <section className="card">
              <h2>Events</h2>
              <table className="table">
                <tbody>
                  {data.events.map((e) => (
                    <tr key={e.id}>
                      <td><b>{e.name}</b></td>
                      <td><Link to={`/teams/${e.team.id}`}>{e.team.name}</Link></td>
                      <td>{day(e.startAt)}</td>
                      <td><Pill>{e.status}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {data.payments.length > 0 && (
            <section className="card">
              <h2>Payments</h2>
              <table className="table">
                <tbody>
                  {data.payments.map((p, i) => (
                    <tr key={p.id ?? i}>
                      <td><b>{naira(p.amountKobo)}</b></td>
                      <td>{p.team ? <Link to={`/teams/${p.team.id}`}>{p.team.name}</Link> : p.enterprise ?? "—"}</td>
                      <td>{day(p.paidAt)}</td>
                      <td className="mono">{p.reference}</td>
                      <td><Pill tone={p.status === "paid" ? "ok" : "warn"}>{p.status}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </Shell>
  );
}
