import { useState } from "react";
import { Link, useParams } from "react-router";
import { ACTION_LABEL, MEMBER_ROLE, api, when, type UserDetail } from "../api";
import { useAuth } from "../auth";
import { ActionDialog, Alert, Loading, Pill, Shell, can, day, relative } from "../components";
import { useLoad, useToast } from "../load";

interface UserRow {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  verified: boolean;
  deleted: boolean;
  lastSeenAt: string | null;
  teams: number;
}

export function Users() {
  const { data, error } = useLoad<{ users: UserRow[] }>("/users");
  return (
    <Shell crumbs="People">
      <h1>People</h1>
      <p className="muted lede">The newest 100 people. Use search to find anyone else by name or email.</p>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Teams</th><th>Last seen</th><th>Joined</th></tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td><Link to={`/users/${u.id}`}>{u.name || "—"}</Link></td>
                  <td>
                    {u.email} {u.deleted ? <Pill tone="bad">Deleted</Pill> : !u.verified && <Pill tone="warn">Not verified</Pill>}
                  </td>
                  <td>{u.teams}</td>
                  <td className="nowrap">{u.lastSeenAt ? relative(u.lastSeenAt) : "—"}</td>
                  <td className="nowrap">{day(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}

type Action = null | "reset" | "verify" | "revoke";

export function User() {
  const { id } = useParams();
  const { me } = useAuth();
  const support = can(me!.staff!.roles, "support");
  const { data, error, reload } = useLoad<UserDetail>(`/users/${id}`);
  const [action, setAction] = useState<Action>(null);
  const [toast, setToast] = useToast();
  const done = (message: string) => () => {
    setAction(null);
    setToast(message);
    void reload();
  };
  const u = data?.user;
  return (
    <Shell crumbs={`People / ${u?.name || u?.email || ""}`}>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && u && (
        <>
          <div className="head">
            <div className="head-main">
              <div className="head-title">
                <h1>{u.name || u.email}</h1>
                {u.deleted ? <Pill tone="bad">Deleted</Pill> : u.verified ? <Pill tone="ok">Email verified</Pill> : <Pill tone="warn">Not verified</Pill>}
              </div>
              <div className="muted small">
                {u.email}
                {u.phone && <> · {u.phone}</>} · joined {day(u.createdAt)} · ID <span className="mono">{u.id}</span>
              </div>
            </div>
            {support && !u.deleted && (
              <div className="row">
                {!u.verified && (
                  <button type="button" className="button" onClick={() => setAction("verify")}>
                    Resend verification
                  </button>
                )}
                <button type="button" className="button" onClick={() => setAction("reset")}>
                  Send password reset
                </button>
                <button type="button" className="button" onClick={() => setAction("revoke")} disabled={data.sessions.length === 0}>
                  Sign out everywhere
                </button>
              </div>
            )}
          </div>
          <div className="split">
            <div className="stack">
              <section className="card">
                <h2>Teams</h2>
                {data.teams.length === 0 ? (
                  <p className="empty">Not on any team.</p>
                ) : (
                  <table className="table">
                    <tbody>
                      {data.teams.map((t) => (
                        <tr key={t.id}>
                          <td><Link to={`/teams/${t.id}`}>{t.name}</Link></td>
                          <td>{MEMBER_ROLE[t.role] ?? t.role}</td>
                          <td>{t.status === "active" ? <Pill tone="ok">Active</Pill> : t.status === "removed" ? <Pill>Removed</Pill> : <Pill tone="warn">Waiting</Pill>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <section className="card">
                <h2>Signed in on</h2>
                {data.sessions.length === 0 ? (
                  <p className="empty">Not signed in anywhere.</p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr><th>Device</th><th>Signed in</th><th>Last seen</th></tr>
                    </thead>
                    <tbody>
                      {data.sessions.map((s, i) => (
                        <tr key={i}>
                          <td><b>{s.device}</b></td>
                          <td className="nowrap">{when(s.startedAt)}</td>
                          <td className="nowrap">{s.lastSeenAt ? relative(s.lastSeenAt) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
            <div className="stack">
              <section className="card">
                <h2>Phones with notifications</h2>
                {data.devices.length === 0 ? (
                  <p className="empty">None. They won't get push notifications.</p>
                ) : (
                  <div className="history">
                    {data.devices.map((d, i) => (
                      <div key={i}>
                        <span className="when">{d.platform === "ios" ? "iPhone" : d.platform === "android" ? "Android" : d.platform}</span>
                        <span>Added {day(d.addedAt)}, last seen {relative(d.lastSeenAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <section className="card">
                <h2>History for this person</h2>
                {data.history.length === 0 ? (
                  <p className="empty">Nothing yet.</p>
                ) : (
                  <div className="history">
                    {data.history.map((h, i) => (
                      <div key={i}>
                        <span className="when">{when(h.at)}</span>
                        <span>
                          {h.staff ?? "Someone"}: {(ACTION_LABEL[h.action] ?? h.action).toLowerCase()}
                          {h.reason && <> · “{h.reason}”</>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
          {action === "reset" && (
            <ActionDialog
              title={`Email ${u.firstName} a password reset link?`}
              intro={<>It goes to {u.email} and works for 1 hour. Never read a link out over the phone.</>}
              confirm="Send link"
              run={(reason) => api(`/users/${u.id}/password-reset`, { body: { reason } })}
              onClose={() => setAction(null)}
              onDone={done("Password reset link sent")}
            />
          )}
          {action === "verify" && (
            <ActionDialog
              title={`Resend ${u.firstName}'s verification email?`}
              intro={<>A new link goes to {u.email} and works for 24 hours. If it keeps not arriving, check the address is right.</>}
              confirm="Resend email"
              run={(reason) => api(`/users/${u.id}/resend-verification`, { body: { reason } })}
              onClose={() => setAction(null)}
              onDone={done("Verification email sent")}
            />
          )}
          {action === "revoke" && (
            <ActionDialog
              title={`Sign ${u.firstName} out everywhere?`}
              intro={`Ends all ${data.sessions.length} sign-ins, on the web and in the app. They sign in again with their password.`}
              confirm="Sign out everywhere"
              run={(reason) => api(`/users/${u.id}/revoke-sessions`, { body: { reason } })}
              onClose={() => setAction(null)}
              onDone={done("Signed out everywhere")}
            />
          )}
        </>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}
