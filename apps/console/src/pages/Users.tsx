import { useState } from "react";
import { Link, useParams } from "react-router";
import { ACTION_LABEL, ApiError, MEMBER_ROLE, api, when, type UserDetail } from "../api";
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

type Action = null | "reset" | "verify" | "revoke" | "export" | "delete";

export function User() {
  const { id } = useParams();
  const { me } = useAuth();
  const support = can(me!.staff!.roles, "support");
  const owner = me!.staff!.roles.includes("owner");
  const { data, error, reload } = useLoad<UserDetail>(`/users/${id}`);
  const [action, setAction] = useState<Action>(null);
  const [toast, setToast] = useToast();
  const [askedVia, setAskedVia] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const done = (message: string) => () => {
    setAskedVia("");
    setConfirmEmail("");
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
                      <tr><th>Device</th><th>Qrono version</th><th>Signed in</th><th>Last seen</th></tr>
                    </thead>
                    <tbody>
                      {data.sessions.map((s, i) => (
                        <tr key={i}>
                          <td><b>{s.device}</b></td>
                          <td>{s.version ?? <span className="muted">Before 1.1.0</span>}</td>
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
              {owner && !u.deleted && (
                <section className="card">
                  <h2>Their data</h2>
                  <p className="small muted">If they ask for a copy of their data, or for their account to be deleted. Check it's really them first (reply to the email on their account).</p>
                  <div className="row">
                    <button type="button" className="button" onClick={() => setAction("export")}>
                      Download their data
                    </button>
                    <button type="button" className="button danger" onClick={() => setAction("delete")}>
                      Delete their account…
                    </button>
                  </div>
                </section>
              )}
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
          {action === "export" && (
            <ActionDialog
              title={`Download ${u.firstName}'s data?`}
              intro="A JSON file of everything Qrono holds about them: account, teams, parts in programs, comments, broadcasts, sign-ins. Send it to the email on their account only."
              confirm="Download"
              needsReason={false}
              run={async () => {
                const reason = askedVia.trim();
                if (reason.length < 3) throw new Error("Say how they asked, and how you know it's them.");
                const res = await api<{ data: unknown }>(`/users/${u.id}/export`, { body: { askedVia: reason } });
                const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = `qrono-data-${u.email}.json`;
                link.click();
                URL.revokeObjectURL(link.href);
              }}
              onClose={() => setAction(null)}
              onDone={done("Downloaded. The request is recorded.")}
            >
              <AskedVia value={askedVia} onChange={setAskedVia} />
            </ActionDialog>
          )}
          {action === "delete" && (
            <ActionDialog
              title={`Delete ${u.firstName}'s account?`}
              intro="This can't be undone. Their name, email, phone, sign-ins and Inbox go; their parts in past programs stay as “Deleted user”. Teams where they're the only person go too. If they're the last Admin of a team with other people, it waits until they hand over."
              confirm="Delete account"
              needsReason={false}
              run={async () => {
                if (askedVia.trim().length < 3) throw new Error("Say how they asked, and how you know it's them.");
                try {
                  return await api(`/users/${u.id}/delete`, { body: { askedVia: askedVia.trim(), confirmEmail } });
                } catch (err) {
                  if (err instanceof ApiError && err.code === "handover_needed") {
                    setAction(null);
                    setToast("Waiting for a handover. See Data requests.");
                    void reload();
                    return new Promise(() => undefined);
                  }
                  throw err;
                }
              }}
              onClose={() => setAction(null)}
              onDone={done("Account deleted")}
            >
              <AskedVia value={askedVia} onChange={setAskedVia} />
              <label>
                Type their email to confirm
                <input type="email" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} placeholder={u.email} />
              </label>
            </ActionDialog>
          )}
        </>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}

function AskedVia({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      How did they ask, and how do you know it's them?
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={2} placeholder="e.g. Emailed support from the address on their account" />
    </label>
  );
}
