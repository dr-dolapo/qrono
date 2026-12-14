import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError, api, naira, shortDate, type EnterpriseAccount, type EnterpriseCommission, type Person } from "../api";
import { Alert, Empty, SelectField, Shell, Submit, TextArea, TextField } from "../components/ui";
import { useCities } from "../useCities";
import { useForm } from "../useForm";

const PRICE_PER_CAMPUS = 10140000; // kobo, yearly (PRD §11.1)
const MIN = 20;

/** "Campus name, First name, Last name, email" per line (commas or tabs, so it can be pasted from a spreadsheet). */
function parseCampuses(text: string, cityId: string) {
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split(/\t|,/).map((x) => x.trim()));
  const bad = rows.findIndex((r) => r.length < 4 || !/@/.test(r[3] ?? ""));
  return {
    campuses: rows.map((r) => ({ name: r[0] ?? "", contactFirstName: r[1] ?? "", contactLastName: r[2] ?? "", contactEmail: r[3] ?? "", cityId: cityId || null })),
    badLine: bad === -1 ? null : bad + 1,
  };
}

/** PRD §11.6: Enterprise customers (Head of Sales only). */
export function Enterprise() {
  const [data, setData] = useState<{ accounts: EnterpriseAccount[]; paymentsReady: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(
    () =>
      api<{ accounts: EnterpriseAccount[]; paymentsReady: boolean }>("/enterprise")
        .then(setData)
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load Enterprise customers.")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const resend = async (a: EnterpriseAccount) => {
    try {
      await api(`/enterprise/${a.id}/invoice`, { body: {} });
      toast.success(`Invoice sent to ${a.contact.email}.`);
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };

  return (
    <Shell
      title="Enterprise"
      action={
        <button type="button" className="button button-primary button-small" onClick={() => setAdding((x) => !x)}>
          {adding ? "Close" : "+ New customer"}
        </button>
      }
    >
      <p className="muted small">Organisations with {MIN} or more campuses, at {naira(PRICE_PER_CAMPUS)} per campus per year. Each campus is its own Qrono team with 20 users.</p>
      <Alert>{error}</Alert>
      {data && !data.paymentsReady && <Alert kind="info">Payments aren't switched on, so invoices can't be sent yet.</Alert>}
      {adding && (
        <NewEnterprise
          onDone={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
      {data === null ? (
        <div className="page-loading" aria-busy="true" />
      ) : data.accounts.length === 0 ? (
        <Empty>No Enterprise customers yet.</Empty>
      ) : (
        <ul className="list">
          {data.accounts.map((a) => (
            <li key={a.id} className="row">
              <span className="row-main">
                <strong>{a.name}</strong>
                <span className="muted">
                  {a.campusCount} campuses · {naira(a.amountKobo)} a year · {a.contact.name} ({a.contact.email})
                  {a.creditedTo ? ` · credited to ${a.creditedTo}` : ""}
                </span>
                <CommissionEditor account={a} onSaved={load} />
                <span className="muted small">
                  {a.status === "active"
                    ? `Paid · renews ${shortDate(a.renewsAt!)}`
                    : a.invoice
                      ? `Invoice sent ${shortDate(a.invoice.sentAt)} · campuses on a 7-day trial until it's paid`
                      : "Invoice not sent yet"}
                </span>
              </span>
              {a.status === "active" ? (
                <span className="pill pill-paid">Active</span>
              ) : (
                <button type="button" className="button button-secondary button-small" onClick={() => resend(a)}>
                  {a.invoice ? "Resend invoice" : "Send invoice"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}

function NewEnterprise({ onDone }: { onDone: () => void }) {
  const cities = useCities();
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    api<{ people: Person[] }>("/people").then((r) => setPeople(r.people.filter((p) => p.status === "active")));
  }, []);
  const [f, setF] = useState({ name: "", contactName: "", contactEmail: "", contactPhone: "", creditedToId: "", cityId: "", campuses: "", agentPct: "", cityLeadPct: "", headPct: "" });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const form = useForm();
  const parsed = parseCampuses(f.campuses, f.cityId);
  const submit = form.handle(async () => {
    if (parsed.badLine) {
      form.setFields({ campuses: `Line ${parsed.badLine} needs a campus name, first name, last name and email.` });
      return;
    }
    if (parsed.campuses.length < MIN) {
      form.setFields({ campuses: `Enterprise needs at least ${MIN} campuses; there are ${parsed.campuses.length}.` });
      return;
    }
    const res = await api<{ invoiceError: string | null }>("/enterprise", {
      body: {
        name: f.name,
        contactName: f.contactName,
        contactEmail: f.contactEmail,
        contactPhone: f.contactPhone,
        creditedToId: f.creditedToId || null,
        commission: commissionBody(f),
        campuses: parsed.campuses,
      },
    });
    toast.success(`${f.name} is set up. Each campus contact gets an email to choose a password.`);
    if (res.invoiceError) toast.warning(res.invoiceError);
    onDone();
  });
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">New Enterprise customer</h2>
      <Alert>{form.error}</Alert>
      <TextField label="Organisation" value={f.name} onChange={set("name")} error={form.fields.name} hint="e.g. the denomination or province" />
      <div className="two">
        <TextField label="Who pays the invoice" value={f.contactName} onChange={set("contactName")} error={form.fields.contactName} />
        <TextField label="Their email" type="email" value={f.contactEmail} onChange={set("contactEmail")} error={form.fields.contactEmail} />
      </div>
      <TextField label="Their phone (optional)" type="tel" value={f.contactPhone} onChange={set("contactPhone")} error={form.fields.contactPhone} />
      <div className="two">
        <SelectField label="Credit the deal to" value={f.creditedToId} onChange={set("creditedToId")} error={form.fields.creditedToId}>
          <option value="">No one</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.firstName} {p.lastName}
            </option>
          ))}
        </SelectField>
        <SelectField label="City (optional, for all campuses)" value={f.cityId} onChange={set("cityId")}>
          <option value="">—</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}, {c.state}
            </option>
          ))}
        </SelectField>
      </div>
      <CommissionFields value={f} onChange={(k, v) => set(k)(v)} error={form.fields["commission"]} />
      <TextArea
        label={`Campuses (${parsed.campuses.length})`}
        value={f.campuses}
        onChange={set("campuses")}
        error={form.fields.campuses}
        rows={8}
        placeholder={"One per line: campus name, contact's first name, last name, email\nRCCG Jesus House, Ade, Bello, ade@example.com"}
        hint={`You can paste from a spreadsheet. Invoice: ${naira(PRICE_PER_CAMPUS * Math.max(parsed.campuses.length, 0))} a year.`}
      />
      <Submit busy={form.busy}>Set up and send invoice</Submit>
    </form>
  );
}

type Pcts = { agentPct: string; cityLeadPct: string; headPct: string };

/** Blank fields mean no commission on the deal; otherwise all three, blanks as 0. */
function commissionBody(v: Pcts): EnterpriseCommission | null {
  if (!v.agentPct.trim() && !v.cityLeadPct.trim() && !v.headPct.trim()) return null;
  const n = (x: string) => Number(x.replace(",", ".").replace("%", "").trim() || "0");
  return { agentPct: n(v.agentPct), cityLeadPct: n(v.cityLeadPct), headPct: n(v.headPct) };
}

/** PRD §12.3: Enterprise commission is set deal by deal. */
function CommissionFields({ value, onChange, error }: { value: Pcts; onChange: (k: keyof Pcts, v: string) => void; error?: string }) {
  return (
    <fieldset className="fieldset">
      <legend>Commission on this deal (optional)</legend>
      <div className="three">
        <TextField label="Agent %" inputMode="decimal" value={value.agentPct} onChange={(v) => onChange("agentPct", v)} />
        <TextField label="City Lead %" inputMode="decimal" value={value.cityLeadPct} onChange={(v) => onChange("cityLeadPct", v)} />
        <TextField label="Head of Sales %" inputMode="decimal" value={value.headPct} onChange={(v) => onChange("headPct", v)} />
      </div>
      <p className="muted small">Percent of each payment after the payment fee (Paystack's) and VAT, for payments in 2027. Leave all three blank for no commission.</p>
      {error && <p className="field-error">{error}</p>}
    </fieldset>
  );
}

function CommissionEditor({ account, onSaved }: { account: EnterpriseAccount; onSaved: () => void }) {
  const c = account.commission;
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Pcts>({ agentPct: c ? String(c.agentPct) : "", cityLeadPct: c ? String(c.cityLeadPct) : "", headPct: c ? String(c.headPct) : "" });
  const form = useForm();
  const save = form.handle(async () => {
    await api(`/enterprise/${account.id}/commission`, { method: "PATCH", body: { commission: commissionBody(v) } });
    toast.success("Commission saved. It applies to payments from now on.");
    setEditing(false);
    onSaved();
  });
  if (!editing) {
    return (
      <span className="muted small">
        Commission: {c ? `agent ${c.agentPct}%, City Lead ${c.cityLeadPct}%, Head of Sales ${c.headPct}%` : "none set"}{" "}
        <button type="button" className="link-button" onClick={() => setEditing(true)}>
          {c ? "Change" : "Set"}
        </button>
      </span>
    );
  }
  return (
    <form onSubmit={save} noValidate className="card form" style={{ marginTop: 8 }}>
      <Alert>{form.error}</Alert>
      <CommissionFields value={v} onChange={(k, x) => setV((p) => ({ ...p, [k]: x }))} error={Object.values(form.fields)[0]} />
      <div className="actions">
        <Submit busy={form.busy}>Save commission</Submit>
        <button type="button" className="button button-secondary" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
