import { useState } from "react";
import { ROLE_LABEL, api, when, type StaffRole } from "../api";
import { useAuth } from "../auth";
import { ActionDialog, Alert, Loading, Pill, Shell } from "../components";
import { useLoad, useToast } from "../load";

interface StaffRow {
  id: string;
  name: string;
  email: string;
  roles: StaffRole[];
  status: "active" | "removed";
  lastSignInAt: string | null;
  addedAt: string;
  invited: boolean;
}

const ROLES: { id: StaffRole; what: string }[] = [
  { id: "support", what: "Teams and people, resend emails, sign people out" },
  { id: "billing", what: "Payments, trials and free plans" },
  { id: "ops", what: "Stuck events and background jobs" },
  { id: "owner", what: "Everything, plus staff and the audit log" },
];

type Dialog = null | { add: true } | { edit: StaffRow } | { remove: StaffRow } | { restore: StaffRow } | { resend: StaffRow };

export function Staff() {
  const { me } = useAuth();
  const { data, error, reload } = useLoad<{ staff: StaffRow[] }>("/staff");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useToast();
  const done = (message: string) => () => {
    setDialog(null);
    setToast(message);
    void reload();
  };
  const active = data?.staff.filter((s) => s.status === "active").length ?? 0;
  const limit = me?.security?.staffLimit ?? 5;
  return (
    <Shell crumbs="Staff">
      <div className="head">
        <div className="head-main">
          <h1>Staff</h1>
          <p className="muted">Who can sign in to the Console, and what they can do. Each person only sees the pages for their roles.</p>
        </div>
        <button type="button" className="button primary" onClick={() => setDialog({ add: true })}>
          Add staff
        </button>
      </div>
      {me?.security && (!me.security.twoStep || !me.security.access) && active >= limit - 1 && (
        <Alert kind="info">
          {active} of {limit} staff. At {limit}, turn two-step sign-in and Cloudflare Access back on before adding more.
        </Alert>
      )}
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Roles</th><th>Last signed in</th><th>Added</th><th /></tr>
            </thead>
            <tbody>
              {data.staff.map((s) => (
                <tr key={s.id}>
                  <td>
                    <b>{s.name}</b>
                    <div className="muted small">{s.email}</div>
                  </td>
                  <td>{s.roles.map((r) => ROLE_LABEL[r]).join(", ")}</td>
                  <td className="nowrap">
                    {s.status === "removed" ? <Pill tone="bad">Removed</Pill> : s.invited ? <Pill tone="warn">Hasn't set a password</Pill> : s.lastSignInAt ? when(s.lastSignInAt) : "Never"}
                  </td>
                  <td className="nowrap">{when(s.addedAt)}</td>
                  <td>
                    {s.id !== me?.staff?.id && (
                      <div className="row">
                        {s.status === "active" ? (
                          <>
                            <button type="button" className="button small" onClick={() => setDialog({ edit: s })}>Roles</button>
                            {s.invited && <button type="button" className="button small" onClick={() => setDialog({ resend: s })}>Resend email</button>}
                            <button type="button" className="button small" onClick={() => setDialog({ remove: s })}>Remove</button>
                          </>
                        ) : (
                          <button type="button" className="button small" onClick={() => setDialog({ restore: s })}>Add back</button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog && "add" in dialog && <AddStaff onClose={() => setDialog(null)} onDone={done("Staff added. They've been emailed a link.")} />}
      {dialog && "edit" in dialog && <EditRoles person={dialog.edit} onClose={() => setDialog(null)} onDone={done("Roles changed")} />}
      {dialog && "remove" in dialog && (
        <ActionDialog
          title={`Remove ${dialog.remove.name}?`}
          intro="They're signed out at once and can't sign in again. What they did stays in the audit log."
          confirm="Remove"
          needsReason={false}
          run={() => api(`/staff/${dialog.remove.id}`, { body: { status: "removed" } })}
          onClose={() => setDialog(null)}
          onDone={done("Removed")}
        />
      )}
      {dialog && "restore" in dialog && (
        <ActionDialog
          title={`Add ${dialog.restore.name} back?`}
          intro="They can sign in again with their old password, with the same roles as before."
          confirm="Add back"
          needsReason={false}
          run={() => api(`/staff/${dialog.restore.id}`, { body: { status: "active" } })}
          onClose={() => setDialog(null)}
          onDone={done("Added back")}
        />
      )}
      {dialog && "resend" in dialog && (
        <ActionDialog
          title={`Email ${dialog.resend.name} a new link?`}
          intro={`It goes to ${dialog.resend.email} and works for 7 days. The old link stops working.`}
          confirm="Send link"
          needsReason={false}
          run={() => api(`/staff/${dialog.resend.id}`, { body: { resendInvite: true } })}
          onClose={() => setDialog(null)}
          onDone={done("Link sent")}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}

function RolePicker({ roles, onChange }: { roles: StaffRole[]; onChange: (r: StaffRole[]) => void }) {
  return (
    <fieldset className="form" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
      <legend className="small" style={{ color: "var(--ink-2)", marginBottom: 6 }}>Roles</legend>
      {ROLES.map((r) => (
        <label key={r.id} className="check" style={{ margin: 0 }}>
          <input type="checkbox" checked={roles.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...roles, r.id] : roles.filter((x) => x !== r.id))} />
          <span>
            <b>{ROLE_LABEL[r.id]}</b> <span className="muted">· {r.what}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function AddStaff({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [firstName, setFirst] = useState("");
  const [lastName, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<StaffRole[]>(["support"]);
  return (
    <ActionDialog
      title="Add staff"
      intro="They get an email with a link to choose a password (works for 7 days). Use their @qrono.co.uk address."
      confirm="Add and email them"
      needsReason={false}
      run={() => {
        if (!roles.length) return Promise.reject(new Error("Choose at least one role."));
        return api("/staff", { body: { firstName, lastName, email, roles } });
      }}
      onClose={onClose}
      onDone={onDone}
    >
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <label style={{ flex: 1 }}>
          First name
          <input type="text" value={firstName} onChange={(e) => setFirst(e.target.value)} required />
        </label>
        <label style={{ flex: 1 }}>
          Last name
          <input type="text" value={lastName} onChange={(e) => setLast(e.target.value)} required />
        </label>
      </div>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <RolePicker roles={roles} onChange={setRoles} />
    </ActionDialog>
  );
}

function EditRoles({ person, onClose, onDone }: { person: StaffRow; onClose: () => void; onDone: () => void }) {
  const [roles, setRoles] = useState<StaffRole[]>(person.roles);
  return (
    <ActionDialog
      title={`${person.name}'s roles`}
      intro="Changes apply from their next page load."
      confirm="Save roles"
      needsReason={false}
      run={() => api(`/staff/${person.id}`, { body: { roles } })}
      onClose={onClose}
      onDone={onDone}
    >
      <RolePicker roles={roles} onChange={setRoles} />
    </ActionDialog>
  );
}
