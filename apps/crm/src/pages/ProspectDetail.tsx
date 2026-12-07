import clsx from "clsx";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { ApiError, api, dateTime, relative, shortDate, type Activity, type Person, type ProspectDetail as Detail } from "../api";
import { useMe } from "../auth";
import { useCities } from "../useCities";
import { Alert, Checkbox, SelectField, Shell, StagePill, Submit, TextArea, TextField } from "../components/ui";
import { useForm } from "../useForm";

const TYPES = [
  { value: "visit", label: "Visit" },
  { value: "call", label: "Call" },
  { value: "note", label: "Note" },
  { value: "follow_up", label: "Follow-up" },
] as const;
const TYPE_LABEL: Record<Activity["type"], string> = { visit: "Visit", call: "Call", note: "Note", follow_up: "Follow-up", system: "Update" };

/** Tomorrow at 10:00, for the follow-up picker (local time, as <input type="datetime-local"> wants it). */
function tomorrowAt10(): string {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(10, 0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** WhatsApp wants international numbers with no "+": Nigerian 0803… becomes 234803…. */
const whatsapp = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d.startsWith("0") ? `234${d.slice(1)}` : d}`;
};

export function ProspectDetail() {
  const { id } = useParams();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"trial" | "lost" | "edit" | null>(null);
  const { user } = useMe();
  const load = useCallback(
    () =>
      api<Detail>(`/prospects/${id}`)
        .then(setData)
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load this prospect.")),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return (
      <Shell title="Prospect" back="/prospects">
        {error ? <Alert>{error}</Alert> : <div className="page-loading" aria-busy="true" />}
      </Shell>
    );
  }
  const { prospect: p, activities } = data;
  const update = (d: Detail) => {
    setData(d);
    setPanel(null);
  };

  return (
    <Shell title={p.name} back="/prospects">
      <section className="card">
        <div className="card-head">
          <StagePill stage={p.stage} />
          <span className="muted small">{[p.denomination, p.city ? `${p.city.name}, ${p.city.state}` : null].filter(Boolean).join(" · ")}</span>
        </div>
        {p.address && <p className="small">{p.address}</p>}
        <p className="small muted">
          {p.owner ? `With ${p.owner.name}` : "Unassigned"} · {p.source === "self_signup" ? "Signed up on their own" : `Added ${shortDate(p.createdAt)}`}
        </p>
        {p.lostReason && p.stage === "lost" && <p className="small">Lost: {p.lostReason}</p>}
        {(p.contact.name || p.contact.phone || p.contact.email) && (
          <div className="contact">
            <p>
              <strong>{p.contact.name ?? "Contact"}</strong>
            </p>
            <div className="button-row">
              {p.contact.phone && (
                <a className="button button-secondary button-small" href={`tel:${p.contact.phone}`}>
                  Call {p.contact.phone}
                </a>
              )}
              {p.contact.phone && (
                <a className="button button-secondary button-small" href={whatsapp(p.contact.phone)} target="_blank" rel="noreferrer">
                  WhatsApp
                </a>
              )}
              {p.contact.email && (
                <a className="button button-secondary button-small" href={`mailto:${p.contact.email}`}>
                  Email
                </a>
              )}
            </div>
          </div>
        )}
      </section>

      {p.team && <TeamCard detail={data} />}
      {p.team && <TeamActions detail={data} role={user.role} onChange={(prospect) => setData({ ...data, prospect })} />}
      {!p.team && user.role !== "fsa" && <AssignOnly detail={data} onChange={(prospect) => setData({ ...data, prospect })} />}

      {!p.team && (
        <div className="button-row actions">
          {p.stage === "lead" && (
            <button type="button" className={clsx("button", panel === "trial" ? "button-secondary" : "button-primary")} onClick={() => setPanel(panel === "trial" ? null : "trial")}>
              Start 7-day trial
            </button>
          )}
          {p.stage === "lead" && (
            <button type="button" className="button button-secondary" onClick={() => setPanel(panel === "lost" ? null : "lost")}>
              Mark lost
            </button>
          )}
          {p.stage === "lost" && <Reopen id={p.id} onDone={update} />}
          <button type="button" className="button button-secondary" onClick={() => setPanel(panel === "edit" ? null : "edit")}>
            Edit details
          </button>
        </div>
      )}
      {panel === "edit" && <EditDetails detail={data} onDone={update} />}
      {panel === "trial" && <StartTrial detail={data} onDone={update} />}
      {panel === "lost" && <MarkLost id={p.id} onDone={update} />}

      <AddActivity id={p.id} onDone={update} />

      <section className="section">
        <h2>History</h2>
        <ul className="timeline">
          {activities.map((a) => (
            <li key={a.id} className={clsx(a.type === "follow_up" && !a.completedAt && "open")}>
              <p className="tl-head">
                <strong>{TYPE_LABEL[a.type]}</strong>
                <span className="muted small">
                  {a.type === "follow_up" ? (a.completedAt ? `Done · was due ${shortDate(a.dueAt!)}` : `Due ${relative(a.dueAt!)} (${dateTime(a.dueAt!)})`) : dateTime(a.occurredAt)}
                  {a.author ? ` · ${a.author.name}` : ""}
                </span>
              </p>
              {a.body && <p className="tl-body">{a.body}</p>}
              {a.type === "follow_up" && !a.completedAt && <FollowUpDone id={a.id} onDone={update} />}
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}

function TeamCard({ detail }: { detail: Detail }) {
  const t = detail.prospect.team!;
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    try {
      await api(`/prospects/${detail.prospect.id}/resend-setup`, { body: {} });
      toast.success("A new link is on its way to the church.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  const planName = t.plan === "trial" ? "Free trial" : t.plan ? t.plan.charAt(0).toUpperCase() + t.plan.slice(1) : "";
  return (
    <section className="card">
      <h2 className="card-title">On Qrono: {t.name}</h2>
      <dl className="facts">
        <div>
          <dt>Plan</dt>
          <dd>
            {planName}
            {t.cycle ? ` (${t.cycle === "monthly" ? "monthly" : "yearly"})` : ""}
          </dd>
        </div>
        {detail.prospect.stage === "trial" && t.trialEndsAt && (
          <div>
            <dt>Trial ends</dt>
            <dd>
              {shortDate(t.trialEndsAt)} ({relative(t.trialEndsAt)})
            </dd>
          </div>
        )}
        {t.paidSince && (
          <div>
            <dt>Paying since</dt>
            <dd>{shortDate(t.paidSince)}</dd>
          </div>
        )}
        <div>
          <dt>Credited to</dt>
          <dd>{t.creditedTo?.name ?? "No one yet"}</dd>
        </div>
        {t.periodEnd && detail.prospect.stage === "paid" && (
          <div>
            <dt>Renews</dt>
            <dd>{shortDate(t.periodEnd)}</dd>
          </div>
        )}
      </dl>
      {t.claimableUntil && !t.claimPending && (
        <Alert kind="info">
          This church signed up without an agent code. If you brought them in, you can{" "}
          <Link to={`/claims?email=${encodeURIComponent(detail.prospect.contact.email ?? "")}`}>claim it</Link> until {shortDate(t.claimableUntil)}.
        </Alert>
      )}
      {t.claimPending && <Alert kind="info">A claim for this church is waiting for a decision.</Alert>}
      {t.waitingForContact && (
        <Alert kind="info">
          The church's contact hasn't chosen a password yet.{" "}
          <button type="button" className="link-button" disabled={busy} onClick={resend}>
            Send the link again
          </button>
        </Alert>
      )}
    </section>
  );
}

function StartTrial({ detail, onDone }: { detail: Detail; onDone: (d: Detail) => void }) {
  const p = detail.prospect;
  // "Pastor Ade Bello" → Ade / Bello: titles aren't part of the name they log in with.
  const [first, ...rest] = (p.contact.name ?? "").replace(/^((pastor|rev(erend)?|dr|bishop|evangelist|apostle|prophet|deacon(ess)?|elder|mr|mrs|ms|miss)\.?\s+)+/i, "").trim().split(/\s+/);
  const [f, setF] = useState({ teamName: p.name, contactFirstName: first ?? "", contactLastName: rest.join(" "), contactEmail: p.contact.email ?? "", contactPhone: p.contact.phone ?? "" });
  const [consent, setConsent] = useState(false);
  const form = useForm();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = form.handle(async () => {
    if (!consent) {
      form.setFields({ consent: "Confirm the contact agreed to Qrono setting up their team." });
      return;
    }
    const res = await api<Detail>(`/prospects/${p.id}/start-trial`, { body: { ...f, consent: true } });
    toast.success(`Trial started. ${f.contactFirstName} will get an email to choose a password.`);
    onDone(res);
  });
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">Start a 7-day trial</h2>
      <p className="muted small">Qrono sets up the church's team, credits you, and emails the contact a link to choose a password. They become the team's Admin.</p>
      <Alert>
        {form.error}
        {form.lastError?.code === "team_exists" && (
          <>
            {" "}
            <Link to={`/claims?email=${encodeURIComponent(f.contactEmail)}`}>Claim it</Link>
          </>
        )}
      </Alert>
      <TextField label="Team name" value={f.teamName} onChange={set("teamName")} error={form.fields.teamName} hint="Usually the church's name, as they'd like to see it." />
      <div className="two">
        <TextField label="Contact's first name" value={f.contactFirstName} onChange={set("contactFirstName")} error={form.fields.contactFirstName} required />
        <TextField label="Last name" value={f.contactLastName} onChange={set("contactLastName")} error={form.fields.contactLastName} required />
      </div>
      <TextField label="Contact's email" type="email" inputMode="email" value={f.contactEmail} onChange={set("contactEmail")} error={form.fields.contactEmail} hint="The email they'll log in with. Check the spelling with them." required />
      <TextField label="Contact's phone (optional)" type="tel" inputMode="tel" value={f.contactPhone} onChange={set("contactPhone")} error={form.fields.contactPhone} />
      <Checkbox label="They agreed to Qrono setting up their team and emailing them." checked={consent} onChange={setConsent} error={form.fields.consent} />
      <Submit busy={form.busy}>Start trial</Submit>
    </form>
  );
}

function MarkLost({ id, onDone }: { id: string; onDone: (d: Detail) => void }) {
  const [reason, setReason] = useState("");
  const form = useForm();
  const submit = form.handle(async () => onDone(await api<Detail>(`/prospects/${id}/lost`, { body: { reason } })));
  return (
    <form onSubmit={submit} noValidate className="card form">
      <Alert>{form.error}</Alert>
      <TextArea label="Why didn't it work out?" value={reason} onChange={setReason} error={form.fields.reason} placeholder="e.g. Not interested for now, already uses another tool" />
      <Submit busy={form.busy}>Mark lost</Submit>
    </form>
  );
}

function Reopen({ id, onDone }: { id: string; onDone: (d: Detail) => void }) {
  const form = useForm();
  return (
    <button type="button" className="button button-secondary" disabled={form.busy} onClick={form.handle(async () => onDone(await api<Detail>(`/prospects/${id}/reopen`, { body: {} })))}>
      Reopen
    </button>
  );
}

function FollowUpDone({ id, onDone }: { id: string; onDone: (d: Detail) => void }) {
  const form = useForm();
  return (
    <button type="button" className="button button-secondary button-small" disabled={form.busy} onClick={form.handle(async () => onDone(await api<Detail>(`/activities/${id}/done`, { body: {} })))}>
      Mark done
    </button>
  );
}

function AddActivity({ id, onDone }: { id: string; onDone: (d: Detail) => void }) {
  const [type, setType] = useState<(typeof TYPES)[number]["value"]>("visit");
  const [body, setBody] = useState("");
  const [due, setDue] = useState(tomorrowAt10());
  const form = useForm();
  const submit = form.handle(async () => {
    const res = await api<Detail>(`/prospects/${id}/activities`, {
      body: { type, body, ...(type === "follow_up" ? { dueAt: due ? new Date(due).toISOString() : undefined } : {}), clientId: crypto.randomUUID() },
    });
    setBody("");
    toast.success(type === "follow_up" ? "Follow-up set." : "Saved.");
    onDone(res);
  });
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">Add to history</h2>
      <div className="chips" role="radiogroup" aria-label="What happened">
        {TYPES.map((t) => (
          <label key={t.value} className={clsx("chip", type === t.value && "chip-on")}>
            <input type="radio" name="activity-type" checked={type === t.value} onChange={() => setType(t.value)} />
            {t.label}
          </label>
        ))}
      </div>
      <Alert>{form.error}</Alert>
      <TextArea label={type === "follow_up" ? "What to do" : "Notes"} value={body} onChange={setBody} error={form.fields.body} />
      {type === "follow_up" && <TextField label="When" type="datetime-local" value={due} onChange={setDue} error={form.fields.dueAt} />}
      <Submit busy={form.busy}>{type === "follow_up" ? "Set follow-up" : "Save"}</Submit>
    </form>
  );
}

/** Leaders' actions on a church that's on Qrono: give it to an agent, extend its trial, change who's credited (Head of Sales). */
function TeamActions({ detail, role, onChange }: { detail: Detail; role: string; onChange: (p: Detail["prospect"]) => void }) {
  const p = detail.prospect;
  const [open, setOpen] = useState<"extend" | "credit" | null>(null);
  const [days, setDays] = useState("7");
  const [reason, setReason] = useState("");
  const [who, setWho] = useState("");
  const people = usePeople(role !== "fsa");
  const form = useForm();
  if (role === "fsa") return null;
  const run = (path: string, body: unknown, done: string) =>
    form.handle(async () => {
      const res = await api<{ prospect: Detail["prospect"] }>(path, { body });
      toast.success(done);
      setOpen(null);
      setReason("");
      onChange(res.prospect);
    });
  return (
    <section className="card form">
      <div className="button-row">
        {p.stage === "trial" || p.stage === "cancelled" ? (
          <button type="button" className="button button-secondary button-small" onClick={() => setOpen(open === "extend" ? null : "extend")}>
            Extend trial
          </button>
        ) : null}
        {role === "head_of_sales" && (
          <button type="button" className="button button-secondary button-small" onClick={() => setOpen(open === "credit" ? null : "credit")}>
            Change credit
          </button>
        )}
        <AssignSelect prospectId={p.id} people={people} onChange={onChange} />
      </div>
      <Alert>{form.error}</Alert>
      {open === "extend" && (
        <>
          <SelectField label="Extra days" value={days} onChange={setDays}>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {d} day{d === 1 ? "" : "s"}
              </option>
            ))}
          </SelectField>
          <TextArea label="Why?" value={reason} onChange={setReason} error={form.fields.reason} />
          <button type="button" className="button button-primary" disabled={form.busy} onClick={run(`/prospects/${p.id}/extend-trial`, { days: Number(days), reason }, "Trial extended.")}>
            Extend trial
          </button>
        </>
      )}
      {open === "credit" && (
        <>
          <SelectField label="Credit to" value={who} onChange={setWho} error={form.fields.salesUserId}>
            <option value="">Choose…</option>
            {people.map((o) => (
              <option key={o.id} value={o.id}>
                {o.firstName} {o.lastName}
              </option>
            ))}
          </SelectField>
          <TextArea label="Why?" value={reason} onChange={setReason} error={form.fields.reason} hint="Kept in the audit log. Payments in the first 12 months move with the credit." />
          <button type="button" className="button button-primary" disabled={form.busy || !who} onClick={run(`/prospects/${p.id}/credit`, { salesUserId: who, reason }, "Credit changed.")}>
            Change credit
          </button>
        </>
      )}
    </section>
  );
}

function AssignOnly({ detail, onChange }: { detail: Detail; onChange: (p: Detail["prospect"]) => void }) {
  const people = usePeople(true);
  return (
    <div className="button-row actions">
      <AssignSelect prospectId={detail.prospect.id} people={people} onChange={onChange} />
    </div>
  );
}

function AssignSelect({ prospectId, people, onChange }: { prospectId: string; people: Person[]; onChange: (p: Detail["prospect"]) => void }) {
  const assign = async (ownerId: string) => {
    if (!ownerId) return;
    try {
      const res = await api<{ prospect: Detail["prospect"] }>(`/prospects/${prospectId}/assign`, { body: { ownerId } });
      toast.success(`Now with ${res.prospect.owner?.name}.`);
      onChange(res.prospect);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };
  return (
    <select className="assign" aria-label="Give to someone" value="" onChange={(e) => assign(e.target.value)}>
      <option value="">Give to…</option>
      {people.map((o) => (
        <option key={o.id} value={o.id}>
          {o.firstName} {o.lastName}
        </option>
      ))}
    </select>
  );
}

function usePeople(enabled: boolean) {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    if (enabled) api<{ people: Person[] }>("/people").then((r) => setPeople(r.people.filter((x) => x.status === "active"))).catch(() => undefined);
  }, [enabled]);
  return people;
}

function EditDetails({ detail, onDone }: { detail: Detail; onDone: (d: Detail) => void }) {
  const p = detail.prospect;
  const cities = useCities();
  const [f, setF] = useState({
    name: p.name,
    denomination: p.denomination ?? "",
    address: p.address ?? "",
    cityId: p.city?.id ?? "",
    contactName: p.contact.name ?? "",
    contactPhone: p.contact.phone ?? "",
    contactEmail: p.contact.email ?? "",
  });
  const [consent, setConsent] = useState(false);
  const form = useForm();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = form.handle(async () => onDone(await api<Detail>(`/prospects/${p.id}`, { method: "PATCH", body: { ...f, cityId: f.cityId || null, consent } })));
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">Edit details</h2>
      <Alert>{form.error}</Alert>
      <TextField label="Church name" value={f.name} onChange={set("name")} error={form.fields.name} />
      <TextField label="Denomination" value={f.denomination} onChange={set("denomination")} />
      <SelectField label="City" value={f.cityId} onChange={set("cityId")} error={form.fields.cityId}>
        <option value="">—</option>
        {cities.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}, {c.state}
          </option>
        ))}
      </SelectField>
      <TextField label="Address" value={f.address} onChange={set("address")} />
      <TextField label="Contact name" value={f.contactName} onChange={set("contactName")} />
      <TextField label="Contact phone" type="tel" value={f.contactPhone} onChange={set("contactPhone")} />
      <TextField label="Contact email" type="email" value={f.contactEmail} onChange={set("contactEmail")} error={form.fields.contactEmail} />
      <Checkbox label="They agreed to be contacted by Qrono." checked={consent} onChange={setConsent} error={form.fields.consent} />
      <Submit busy={form.busy}>Save</Submit>
    </form>
  );
}
