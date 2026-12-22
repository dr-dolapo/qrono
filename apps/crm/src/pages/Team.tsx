import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, ROLE_LABEL, api, relative, type Person, type Role } from "../api";
import { useMe } from "../auth";
import { Alert, Empty, SelectField, Shell, Submit, TextField } from "../components/ui";
import { reloadCities, useCities } from "../useCities";
import { useForm } from "../useForm";

const NIGERIAN_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu",
  "FCT (Abuja)", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo",
  "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
];

/** The sales team (PRD §12.1). City Leads see their agents; the Head of Sales manages everyone and the cities. */
export function Team() {
  const { user } = useMe();
  const isBoss = user.role === "head_of_sales";
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(
    () =>
      api<{ people: Person[] }>("/people")
        .then((r) => setPeople(r.people))
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the team.")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const leaders = (people ?? []).filter((p) => p.status === "active" && (p.role === "city_lead" || p.role === "head_of_sales"));
  const byId = new Map((people ?? []).map((p) => [p.id, p]));

  return (
    <Shell
      title="Team"
      action={
        isBoss && (
          <button type="button" className="button button-primary button-small" onClick={() => setAdding((a) => !a)}>
            {adding ? "Close" : "+ Add person"}
          </button>
        )
      }
    >
      <nav className="quick-links" aria-label="More">
        <Link to="/pool" className="button button-secondary button-small">Unassigned</Link>
        <Link to="/reports" className="button button-secondary button-small">Reports</Link>
        <Link to="/commission" className="button button-secondary button-small">Commission</Link>
        {isBoss && <Link to="/enterprise" className="button button-secondary button-small">Enterprise</Link>}
      </nav>
      <Alert>{error}</Alert>
      {adding && (
        <AddPerson
          leaders={leaders}
          onDone={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
      {people === null ? (
        <div className="page-loading" aria-busy="true" />
      ) : (
        <ul className="list">
          {people.map((p) => (
            <PersonRow key={p.id} person={p} lead={p.reportsToId ? byId.get(p.reportsToId) : undefined} isBoss={isBoss} isMe={p.id === user.id} leaders={leaders} people={people} onChanged={load} />
          ))}
        </ul>
      )}
      {isBoss && <Cities leaders={leaders.filter((l) => l.role === "city_lead")} />}
    </Shell>
  );
}

function PersonRow({ person: p, lead, isBoss, isMe, leaders, people, onChanged }: { person: Person; lead?: Person; isBoss: boolean; isMe: boolean; leaders: Person[]; people: Person[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [reassignTo, setReassignTo] = useState("");
  const [role, setRole] = useState<Role>(p.role);
  const [reportsTo, setReportsTo] = useState(p.reportsToId ?? "");
  const form = useForm();
  const act = (path: string, body: unknown, done: string) =>
    form.handle(async () => {
      await api(path, { body });
      toast.success(done);
      onChanged();
    });
  const save = form.handle(async () => {
    await api(`/people/${p.id}`, { method: "PATCH", body: { role, reportsToId: role === "head_of_sales" ? null : reportsTo || null } });
    toast.success(`${p.firstName}'s role is saved.`);
    setOpen(false);
    onChanged();
  });
  const others = people.filter((x) => x.status === "active" && x.id !== p.id);

  return (
    <li className={p.status === "deactivated" ? "is-off" : undefined}>
      <button type="button" className="row" onClick={() => isBoss && !isMe && setOpen((o) => !o)} aria-expanded={isBoss && !isMe ? open : undefined}>
        <span className="row-main">
          <strong>
            {p.firstName} {p.lastName} {isMe && <span className="muted">(you)</span>}
          </strong>
          <span className="muted">
            {ROLE_LABEL[p.role]}
            {lead ? ` · reports to ${lead.firstName}` : ""}
            {p.cities.length ? ` · ${p.cities.map((c) => c.name).join(", ")}` : ""}
          </span>
          <span className="muted small">
            Code {p.agentCode} · {p.prospectCount} prospects ·{" "}
            {p.status === "deactivated" ? "Turned off" : p.invited ? "Hasn't set a password yet" : p.lastLoginAt ? `Last in ${relative(p.lastLoginAt)}` : "Never logged in"}
          </span>
        </span>
      </button>
      {open && (
        <div className="card form">
          <Alert>{form.error}</Alert>
          {p.status === "active" ? (
            <>
              <div className="two">
                <SelectField label="Role" value={role} onChange={(v) => setRole(v as Role)} error={form.fields.role}>
                  <option value="fsa">Field Sales Agent</option>
                  <option value="city_lead">City Lead</option>
                  <option value="head_of_sales">Head of Sales</option>
                </SelectField>
                {role !== "head_of_sales" && (
                  <SelectField label="Reports to" value={reportsTo} onChange={setReportsTo} error={form.fields.reportsToId}>
                    <option value="">Choose…</option>
                    {leaders
                      .filter((l) => l.id !== p.id && (role === "fsa" || l.role === "head_of_sales"))
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.firstName} {l.lastName} ({ROLE_LABEL[l.role]})
                        </option>
                      ))}
                  </SelectField>
                )}
              </div>
              <div className="button-row">
                <button type="button" className="button button-primary button-small" disabled={form.busy} onClick={save}>
                  Save role
                </button>
                {p.invited && (
                  <button type="button" className="button button-secondary button-small" disabled={form.busy} onClick={act(`/people/${p.id}/resend-invite`, {}, `Sent ${p.firstName} a new link.`)}>
                    Resend welcome email
                  </button>
                )}
                <button type="button" className="button button-secondary button-small" disabled={form.busy} onClick={act(`/people/${p.id}/new-code`, {}, `${p.firstName} has a new agent code. The old one no longer works.`)}>
                  New agent code
                </button>
              </div>
              <div className="danger">
                <SelectField label={`Turn off ${p.firstName}'s account. Their open leads and churches go to:`}
                  hint="Whoever takes over earns the commission on those churches' later payments." value={reassignTo} onChange={setReassignTo}>
                  <option value="">The unassigned pool</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.firstName} {o.lastName}
                    </option>
                  ))}
                </SelectField>
                <button type="button" className="button button-danger button-small" disabled={form.busy} onClick={act(`/people/${p.id}/deactivate`, { reassignToId: reassignTo || null }, `${p.firstName}'s account is turned off.`)}>
                  Turn off account
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="button button-secondary button-small" disabled={form.busy} onClick={act(`/people/${p.id}/reactivate`, {}, `${p.firstName}'s account is back on.`)}>
              Turn account back on
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function AddPerson({ leaders, onDone }: { leaders: Person[]; onDone: () => void }) {
  const { user } = useMe();
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", phone: "", role: "fsa", reportsToId: user.id });
  const form = useForm();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = form.handle(async () => {
    const res = await api<{ person: { agentCode: string } }>("/people", { body: { ...f, reportsToId: f.role === "head_of_sales" ? undefined : f.reportsToId } });
    toast.success(`${f.firstName} is added, with agent code ${res.person.agentCode}. They'll get an email to choose a password.`);
    onDone();
  });
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">Add someone to the sales team</h2>
      <Alert>{form.error}</Alert>
      <div className="two">
        <TextField label="First name" value={f.firstName} onChange={set("firstName")} error={form.fields.firstName} required />
        <TextField label="Last name" value={f.lastName} onChange={set("lastName")} error={form.fields.lastName} required />
      </div>
      <TextField label="Email" type="email" inputMode="email" value={f.email} onChange={set("email")} error={form.fields.email} required />
      <TextField label="Phone (optional)" type="tel" inputMode="tel" value={f.phone} onChange={set("phone")} error={form.fields.phone} />
      <div className="two">
        <SelectField label="Role" value={f.role} onChange={set("role")} error={form.fields.role}>
          <option value="fsa">Field Sales Agent</option>
          <option value="city_lead">City Lead</option>
          <option value="head_of_sales">Head of Sales</option>
        </SelectField>
        {f.role !== "head_of_sales" && (
          <SelectField label="Reports to" value={f.reportsToId} onChange={set("reportsToId")} error={form.fields.reportsToId}>
            {leaders
              .filter((l) => f.role === "fsa" || l.role === "head_of_sales")
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.firstName} {l.lastName} ({ROLE_LABEL[l.role]})
                </option>
              ))}
          </SelectField>
        )}
      </div>
      <Submit busy={form.busy}>Add and email them</Submit>
    </form>
  );
}

function Cities({ leaders }: { leaders: Person[] }) {
  const cities = useCities();
  const [list, setList] = useState(cities);
  useEffect(() => setList(cities), [cities]);
  const [name, setName] = useState("");
  const [state, setState] = useState("");
  const form = useForm();
  const refresh = async () => {
    reloadCities();
    const r = await api<{ cities: typeof cities }>("/cities");
    setList(r.cities);
  };
  const add = form.handle(async () => {
    await api("/cities", { body: { name, state } });
    setName("");
    await refresh();
    toast.success(`${name} added.`);
  });
  const setLead = async (cityId: string, cityLeadId: string) => {
    try {
      await api(`/cities/${cityId}`, { method: "PATCH", body: { cityLeadId: cityLeadId || null } });
      await refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };
  return (
    <section className="section">
      <h2>Cities</h2>
      <p className="muted small">Each city has one City Lead. A City Lead can cover several cities.</p>
      {list.length === 0 ? (
        <Empty>No cities yet. Add the first below.</Empty>
      ) : (
        <ul className="list">
          {list.map((c) => (
            <li key={c.id} className="row city-row">
              <span className="row-main">
                <strong>{c.name}</strong>
                <span className="muted">{c.state}</span>
              </span>
              <select aria-label={`City Lead for ${c.name}`} value={c.cityLead?.id ?? ""} onChange={(e) => setLead(c.id, e.target.value)}>
                <option value="">No City Lead</option>
                {leaders.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.firstName} {l.lastName}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} noValidate className="card form">
        <Alert>{form.error}</Alert>
        <div className="two">
          <TextField label="City or town" value={name} onChange={setName} error={form.fields.name} />
          <SelectField label="State" value={state} onChange={setState} error={form.fields.state}>
            <option value="">Choose…</option>
            {NIGERIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectField>
        </div>
        <Submit busy={form.busy}>Add city</Submit>
      </form>
    </section>
  );
}
