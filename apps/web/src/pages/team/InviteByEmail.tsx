import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ROLE_LABEL, api, type Role } from "../../api";
import { Alert } from "../../components/Form";
import { useForm } from "../../useForm";
import { SwapText } from "../../components/SwapText";

/** QR007: invite someone by email with a role. Only Admins can invite Admins. */
export function InviteByEmail({
  teamId,
  myRole,
  defaultRole,
  expiryDays,
  onInvited,
}: {
  teamId: string;
  myRole: Role;
  defaultRole: Role;
  expiryDays: number;
  onInvited: (email: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  // Planners add Members; Admins can also add Planners and Admins.
  const roles: Role[] = myRole === "approver" ? ["member", "admin", "approver"] : ["member"];
  // The team's default, if this person may invite that role; otherwise Member.
  const startRole: Role = roles.includes(defaultRole) ? defaultRole : "member";
  const [role, setRole] = useState<Role>(startRole);
  useEffect(() => setRole(startRole), [startRole]);
  const form = useForm();

  const submit = form.handle(async () => {
    await api(`/teams/${teamId}/invites`, { body: { email, role } });
    const sentTo = email.trim().toLowerCase();
    setEmail("");
    setRole(startRole);
    await onInvited(sentTo);
  });

  return (
    <section className="settings-section" aria-labelledby="invite-heading">
      <div className="section-head">
        <h2 id="invite-heading">Invite by email</h2>
      </div>
      <p>They'll get an email with a link to join. Invitations last {expiryDays} days.</p>
      <form onSubmit={submit} noValidate className="invite-row">
        <label className="visually-hidden" htmlFor="invite-email">
          Email address
        </label>
        <input
          id="invite-email"
          className="input-filled"
          type="email"
          inputMode="email"
          autoComplete="off"
          placeholder="Enter email address"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={form.fields.email ? true : undefined}
          aria-describedby={form.fields.email ? "invite-email-error" : undefined}
        />
        <label className="visually-hidden" htmlFor="invite-role">
          Role
        </label>
        <select id="invite-role" className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <button type="submit" className="button button-primary button-auto" disabled={form.busy}>
          <SwapText text={form.busy ? "Sending…" : "Send invite"} />
        </button>
      </form>
      {form.fields.email && (
        <p className="field-error" id="invite-email-error">
          {form.fields.email}
        </p>
      )}
      {form.fields.role && <p className="field-error">{form.fields.role}</p>}
      <Alert>
        {form.error}
        {form.errorCode === "user_limit" && myRole === "approver" && (
          <>
            {" "}
            <Link to="/admin/billing">See plans</Link>
          </>
        )}
      </Alert>
    </section>
  );
}
