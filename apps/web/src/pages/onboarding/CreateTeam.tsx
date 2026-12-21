import clsx from "clsx";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { ApiError, api } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { Alert, AuthLayout, SubmitButton, TextField } from "../../components/Form";
import { useForm } from "../../useForm";
import { browserTimeZone } from "../../time";
import { ServiceRow, type ServiceDraft } from "../../components/RegularServicesFields";
import { Icon } from "../../components/Icon";

/** Church comes first and is chosen to start with: most teams are churches, and it shapes the words. */
const ORG_TYPES = [
  { value: "church", label: "Church" },
  { value: "company", label: "Company or organisation" },
  { value: "other", label: "Something else" },
] as const;

/** QR047: "How did you hear about us?" */
const SOURCES = [
  { value: "field_agent", label: "A Qrono field agent" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "friend_or_church", label: "A friend or another church" },
  { value: "event", label: "An event" },
  { value: "other", label: "Somewhere else" },
] as const;

const STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo",
  "Ekiti", "Enugu", "FCT (Abuja)", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos",
  "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara", "Outside Nigeria",
];

/** Agent codes: 6 characters from this set, ignoring case, spaces and dashes (PRD §12.2). */
const tidyCode = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, "");
const LOOKS_LIKE_CODE = /^[ADFHJKMNPRTUVWXY4679]{6}$/;

/** Checks an agent code as it's typed and shows whose it is ("Tunde A."). */
function useAgentLookup(code: string) {
  const [result, setResult] = useState<{ code: string; name?: string; error?: string } | null>(null);
  useEffect(() => {
    const tidy = tidyCode(code);
    if (tidy.length < 6) {
      setResult(null);
      return;
    }
    if (!LOOKS_LIKE_CODE.test(tidy)) {
      setResult({ code: tidy, error: "Agent codes are 6 letters and numbers, like K7M9TX." });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<{ agent: { name: string } }>(`/agent-codes/${tidy}`)
        .then((r) => !cancelled && setResult({ code: tidy, name: r.agent.name }))
        .catch((err) => !cancelled && setResult({ code: tidy, error: err instanceof ApiError ? err.message : undefined }));
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code]);
  return result;
}

/** QR006: every new user creates (or later, joins) a team before planning events. */
export function CreateTeam() {
  const [name, setName] = useState("");
  const [orgType, setOrgType] = useState<string>("church");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [heard, setHeard] = useState("");
  const [heardDetail, setHeardDetail] = useState("");
  const [agentCode, setAgentCode] = useState("");
  // Most churches meet on Sunday morning, so that's where the list starts.
  const [services, setServices] = useState<ServiceDraft[]>([{ weekday: 0, frequency: "weekly", monthWeek: null, times: ["10:00"] }]);
  const form = useForm();
  const { user, refresh, setCurrentTeam } = useAuth();
  const navigate = useNavigate();
  const agent = useAgentLookup(heard === "field_agent" ? agentCode : "");
  const ids = { heard: useId(), state: useId() };

  const submit = form.handle(async () => {
    if (!heard) {
      form.setFields({ heardAboutUs: "Tell us how you heard about Qrono." });
      return;
    }
    const noTimes = services.findIndex((s) => s.times.length === 0);
    if (noTimes >= 0) {
      form.setFields({ [`regularServices.${noTimes}`]: "Add a time, or remove this day." });
      return;
    }
    const { team } = await api<{ team: { id: string } }>("/teams", {
      body: {
        name,
        timezone: browserTimeZone(),
        organisationType: orgType,
        city,
        state,
        heardAboutUs: heard,
        heardAboutUsDetail: heard === "other" ? heardDetail : "",
        agentCode: heard === "field_agent" ? agentCode : "",
        regularServices: services,
      },
    });
    await refresh();
    setCurrentTeam(team.id);
    navigate("/admin", { replace: true });
  });

  const codeError = form.fields.agentCode ?? agent?.error;

  return (
    <AuthLayout
      title={`Welcome, ${user?.firstName ?? ""}`}
      subtitle="Create a team to start planning events. You get a free 7-day trial, and you can invite people once it's set up."
    >
      <form onSubmit={submit} noValidate>
        <Alert>{form.error}</Alert>
        <TextField
          label="Team name"
          value={name}
          onChange={setName}
          error={form.fields.name}
          hint="Usually your church, company or department, e.g. “Grace Chapel Ibadan”."
          autoComplete="organization"
          required
        />

        <fieldset className="signup-question">
          <legend>What kind of organisation are you?</legend>
          <div className="chips">
            {ORG_TYPES.map((o) => (
              <label key={o.value} className={clsx("chip", orgType === o.value && "chip-on")}>
                <input type="radio" name="orgType" value={o.value} checked={orgType === o.value} onChange={() => setOrgType(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="signup-question">
          <legend>{orgType === "church" ? "When does your church hold services?" : "Does your team meet regularly?"}</legend>
          <p className="field-hint">
            {orgType === "church"
              ? "Add a row for each day. Several services on one day share one program. When you plan an event, Qrono offers the next one first."
              : "Add a row for each regular meeting, or leave this empty. When you plan an event, Qrono offers the next one first."}
          </p>
          <div className="rs-list">
            {services.map((s, i) => (
              <ServiceRow
                key={i}
                value={s}
                onChange={(next) => setServices((list) => list.map((x, j) => (j === i ? next : x)))}
                onRemove={() => setServices((list) => list.filter((_, j) => j !== i))}
                error={form.fields[`regularServices.${i}`] ?? form.fields[`regularServices.${i}.times`]}
              />
            ))}
          </div>
          <button
            type="button"
            className="link-button rs-add"
            onClick={() => setServices((list) => [...list, { weekday: 3, frequency: "weekly", monthWeek: null, times: ["18:00"] }])}
          >
            <Icon name="plus" /> Add another day
          </button>
        </fieldset>

        <div className="field-row">
          <TextField label="City or town" value={city} onChange={setCity} error={form.fields.city} autoComplete="address-level2" />
          <div className="field">
            <label htmlFor={ids.state}>State</label>
            <select id={ids.state} value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">Choose…</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor={ids.heard}>How did you hear about Qrono?</label>
          <select
            id={ids.heard}
            value={heard}
            onChange={(e) => setHeard(e.target.value)}
            aria-invalid={form.fields.heardAboutUs ? true : undefined}
            aria-describedby={form.fields.heardAboutUs ? `${ids.heard}-error` : undefined}
            required
          >
            <option value="">Choose…</option>
            {SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          {form.fields.heardAboutUs && (
            <p id={`${ids.heard}-error`} className="field-error">
              {form.fields.heardAboutUs}
            </p>
          )}
        </div>

        {heard === "other" && <TextField label="Where did you hear about us?" value={heardDetail} onChange={setHeardDetail} error={form.fields.heardAboutUsDetail} />}

        {heard === "field_agent" && (
          <>
            <TextField
              label="Agent code (optional)"
              value={agentCode}
              onChange={(v) => setAgentCode(v.toUpperCase())}
              error={codeError}
              hint="The 6-character code your agent gave you, so they're thanked for helping you."
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={9}
            />
            {agent?.name && !codeError && (
              <p className="agent-found" role="status">
                ✓ {agent.name}
              </p>
            )}
          </>
        )}

        <SubmitButton busy={form.busy}>Create team</SubmitButton>
      </form>
    </AuthLayout>
  );
}
