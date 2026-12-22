import { useState } from "react";
import { toast } from "sonner";
import { ApiError, api, type EventDetail } from "../../api";
import { Notice } from "../../components/Notice";

/**
 * People on the program with no email (there's no People tab any more: everyone involved is on
 * the agenda). Without an email they aren't sent the program or their part, so this asks for one,
 * right above the agenda, until each has an email.
 */
export function MissingEmails({ detail, reloadPeople, reloadEvent }: { detail: EventDetail; reloadPeople: () => void; reloadEvent: () => void }) {
  const missing = detail.participants.filter((p) => !p.email && p.contactId);
  if (!missing.length) return null;
  return (
    <Notice kind="info" title={`${missing.map((p) => p.name).join(", ")} ${missing.length === 1 ? "has" : "have"} no email`}>
      <p className="missing-lead">Without one they won't be sent the program or their part, so someone will need to tell them when they're on.</p>
      <ul className="missing-list">
        {missing.map((p) => (
          <li key={p.id}>
            <AddEmail
              name={p.name}
              onSave={async (email) => {
                await api(`/teams/${detail.event.teamId}/people/${p.contactId}`, { method: "PATCH", body: { email } });
                reloadPeople();
                reloadEvent();
                toast.success(`Email added for ${p.name}`);
              }}
            />
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function AddEmail({ name, onSave }: { name: string; onSave: (email: string) => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="add-email"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSave(email.trim());
          setEmail("");
        } catch (err) {
          setError(err instanceof ApiError ? (err.fields.email ?? err.message) : "Couldn't save the email.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="visually-hidden" htmlFor={`email-${name}`}>
        Email for {name}
      </label>
      <input id={`email-${name}`} type="email" inputMode="email" placeholder={`${name}'s email`} value={email} onChange={(e) => setEmail(e.target.value)} />
      <button type="submit" className="button button-secondary button-small" disabled={busy || !email.trim()}>
        Add email
      </button>
      {error && <span className="field-error">{error}</span>}
    </form>
  );
}
