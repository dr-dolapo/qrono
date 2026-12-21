import { useEffect, useState } from "react";
import { ApiError, api, serviceWord, type OrganisationType, type RegularService, type RegularServicesResponse } from "../../api";
import { Alert } from "../../components/Form";
import { Icon } from "../../components/Icon";
import { ServiceRow, WEEKDAYS, howOften, timesLabel, type ServiceDraft } from "../../components/RegularServicesFields";

type Editing = { id: string | null; name: string; draft: ServiceDraft };

/**
 * Settings → Regular services: what the team holds again and again. New event offers the
 * next one first. Changing them doesn't touch events already planned.
 */
export function RegularServicesSettings({ teamId, organisationType }: { teamId: string; organisationType: OrganisationType | null }) {
  const [services, setServices] = useState<RegularService[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const word = serviceWord(organisationType);

  useEffect(() => {
    api<RegularServicesResponse>(`/teams/${teamId}/regular-services`)
      .then((r) => setServices(r.services))
      .catch(() => setError(`Couldn't load your regular ${word}s.`));
  }, [teamId, word]);

  async function save() {
    if (!editing) return;
    if (!editing.draft.times.length) return setFieldError("Add at least one time.");
    setBusy(true);
    setError(null);
    setFieldError(undefined);
    try {
      const body = { ...editing.draft, name: editing.name.trim() || undefined };
      const res = editing.id
        ? await api<{ services: RegularService[] }>(`/teams/${teamId}/regular-services/${editing.id}`, { method: "PATCH", body })
        : await api<{ services: RegularService[] }>(`/teams/${teamId}/regular-services`, { body });
      setServices(res.services);
      setEditing(null);
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFieldError(Object.values(err.fields)[0]);
      else setError(err instanceof ApiError ? err.message : "Couldn't save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: RegularService) {
    setError(null);
    try {
      setServices((await api<{ services: RegularService[] }>(`/teams/${teamId}/regular-services/${s.id}`, { method: "DELETE" })).services);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't remove it. Check your connection and try again.");
    }
  }

  const editor = editing && (
    <div className="rs-editor">
      <div className="field">
        <label htmlFor="rs-name">Name</label>
        <input
          id="rs-name"
          className="input-filled"
          value={editing.name}
          placeholder={`${WEEKDAYS[editing.draft.weekday]} ${word}`}
          maxLength={80}
          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
        />
      </div>
      <ServiceRow value={editing.draft} onChange={(draft) => setEditing({ ...editing, draft })} error={fieldError} />
      <div className="rs-editor-actions">
        <button type="button" className="button button-secondary" onClick={() => (setEditing(null), setFieldError(undefined))} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="button" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );

  if (!services) return error ? <Alert>{error}</Alert> : <p className="field-hint">Loading…</p>;
  return (
    <div className="rs-settings">
      <Alert>{error}</Alert>
      {services.length === 0 && !editing && <p className="field-hint">No regular {word}s yet.</p>}
      {services.length > 0 && (
        <ul className="rs-settings-list">
          {services.map((s) =>
            editing?.id === s.id ? (
              <li key={s.id}>{editor}</li>
            ) : (
              <li key={s.id} className="rs-settings-item">
                <Icon name="repeat" />
                <span className="rs-settings-name">{s.name}</span>
                <span className="rs-settings-when">{howOften(s)}</span>
                <span className="rs-settings-times">{timesLabel(s.times)}</span>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => setEditing({ id: s.id, name: s.name, draft: { weekday: s.weekday, frequency: s.frequency, monthWeek: s.monthWeek, times: s.times } })}
                >
                  Edit
                </button>
                <button type="button" className="link-button danger-link" onClick={() => void remove(s)}>
                  Remove
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {editing && !editing.id && editor}
      {!editing && (
        <button
          type="button"
          className="button button-secondary rs-add"
          onClick={() => setEditing({ id: null, name: "", draft: { weekday: 0, frequency: "weekly", monthWeek: null, times: ["10:00"] } })}
        >
          <Icon name="plus" /> Add a regular {word}
        </button>
      )}
    </div>
  );
}
