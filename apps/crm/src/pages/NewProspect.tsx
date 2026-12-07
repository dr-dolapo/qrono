import { useState } from "react";
import { useNavigate } from "react-router";
import { api, type ProspectDetail } from "../api";
import { Alert, Checkbox, SelectField, Shell, Submit, TextArea, TextField } from "../components/ui";
import { useCities } from "../useCities";
import { useForm } from "../useForm";

/** Log a church as a lead, usually during a visit (PRD §12.4). */
export function NewProspect() {
  const cities = useCities();
  const navigate = useNavigate();
  const form = useForm();
  const [f, setF] = useState({ name: "", denomination: "", address: "", cityId: "", contactName: "", contactPhone: "", contactEmail: "", note: "" });
  const [visited, setVisited] = useState(true);
  const [consent, setConsent] = useState(false);
  const [duplicates, setDuplicates] = useState<{ id: string; name: string; owner: string }[] | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const save = (confirmDuplicate: boolean) =>
    form.handle(async () => {
      try {
        const res = await api<ProspectDetail>("/prospects", {
          body: { ...f, cityId: f.cityId || null, visited, consent, confirmDuplicate, clientId: crypto.randomUUID() },
        });
        navigate(`/prospects/${res.prospect.id}`, { replace: true });
      } catch (err) {
        const dupes = (err as { data?: { duplicates?: typeof duplicates } }).data?.duplicates;
        if (dupes) {
          setDuplicates(dupes);
          return;
        }
        throw err;
      }
    });

  return (
    <Shell title="New lead" back="/prospects">
      <form onSubmit={save(false)} noValidate className="form">
        <Alert>{form.error}</Alert>
        {duplicates && (
          <div className="alert alert-info" role="status">
            <p>
              <strong>This church may already be in the CRM:</strong>
            </p>
            <ul>
              {duplicates.map((d) => (
                <li key={d.id}>
                  {d.name}, with {d.owner}
                </li>
              ))}
            </ul>
            <p>Check with your City Lead before adding it again.</p>
            <div className="button-row">
              <button type="button" className="button button-secondary button-small" onClick={() => setDuplicates(null)}>
                Edit details
              </button>
              <button type="button" className="button button-primary button-small" onClick={() => save(true)()}>
                It's a different church: add it
              </button>
            </div>
          </div>
        )}
        <TextField label="Church name" value={f.name} onChange={set("name")} error={form.fields.name} autoComplete="organization" required />
        <TextField label="Denomination (optional)" value={f.denomination} onChange={set("denomination")} error={form.fields.denomination} />
        <SelectField label="City" value={f.cityId} onChange={set("cityId")} error={form.fields.cityId} hint={cities.length === 0 ? "Your Head of Sales adds cities." : undefined}>
          <option value="">Choose…</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}, {c.state}
            </option>
          ))}
        </SelectField>
        <TextField label="Address (optional)" value={f.address} onChange={set("address")} error={form.fields.address} autoComplete="street-address" />
        <h2 className="form-heading">Contact</h2>
        <TextField label="Name" value={f.contactName} onChange={set("contactName")} error={form.fields.contactName} hint="Usually the pastor, church administrator or events lead." />
        <TextField label="Phone" type="tel" inputMode="tel" value={f.contactPhone} onChange={set("contactPhone")} error={form.fields.contactPhone} autoComplete="tel" />
        <TextField label="Email" type="email" inputMode="email" value={f.contactEmail} onChange={set("contactEmail")} error={form.fields.contactEmail} autoComplete="email" />
        {(f.contactName || f.contactPhone || f.contactEmail) && (
          <Checkbox label="They agreed to be contacted by Qrono." checked={consent} onChange={setConsent} error={form.fields.consent} />
        )}
        <h2 className="form-heading">This visit</h2>
        <Checkbox label="I visited them today" checked={visited} onChange={setVisited} />
        <TextArea label="Notes (optional)" value={f.note} onChange={set("note")} error={form.fields.note} placeholder="Who you met, what they run, what they need" />
        <Submit busy={form.busy}>Save lead</Submit>
      </form>
    </Shell>
  );
}
