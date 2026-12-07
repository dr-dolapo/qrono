import { Stack, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Text, View } from "react-native";
import { Button, Card, Check, Chips, Field, Notice, Screen, StagePill, Title, styles } from "../../components/ui";
import { ApiError, api } from "../../lib/api";
import { writeCache } from "../../lib/cache";
import { addActivity, isLocalId, pendingActivities, pendingLeads, resolveId, useSync, type NewActivity } from "../../lib/sync";
import { useCached } from "../../lib/useCached";
import { dateTime, relative, shortDate, type Activity, type ProspectDetail } from "../../lib/types";
import { colors, font, space } from "../../theme";

const TYPE_LABEL: Record<Activity["type"], string> = { visit: "Visit", call: "Call", note: "Note", follow_up: "Follow-up", system: "Update" };

/** Follow-up times that are quick to pick with a thumb. */
function followUpAt(choice: "tomorrow" | "3days" | "week"): string {
  const d = new Date();
  d.setDate(d.getDate() + (choice === "tomorrow" ? 1 : choice === "3days" ? 3 : 7));
  d.setHours(10, 0, 0, 0);
  return d.toISOString();
}

/** WhatsApp wants international numbers with no "+": Nigerian 0803… becomes 234803…. */
const whatsapp = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d.startsWith("0") ? `234${d.slice(1)}` : d}`;
};

export default function ProspectScreen() {
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  useSync();
  const id = resolveId(decodeURIComponent(raw));
  const local = isLocalId(id);
  const { data, error, refreshing, reload, replace } = useCached<ProspectDetail>(local ? null : `prospect:${id}`, local ? null : `/prospects/${id}`);
  const [panel, setPanel] = useState<"trial" | "lost" | null>(null);

  const prospect = local ? pendingLeads().find((p) => p.id === id) : data?.prospect;
  const activities = [...pendingActivities(id), ...(data?.activities ?? [])];
  const updated = (d: ProspectDetail) => {
    replace(d);
    setPanel(null);
  };

  if (!prospect) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Prospect" }} />
        {error ? <Notice>{error}</Notice> : <Text style={styles.muted}>{local ? "This lead has been sent. Pull to refresh the list." : "Loading…"}</Text>}
      </Screen>
    );
  }
  const p = prospect;
  const t = p.team;

  return (
    <Screen onRefresh={local ? undefined : reload} refreshing={refreshing}>
      <Stack.Screen options={{ title: p.name }} />
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
          <StagePill stage={p.stage} />
          {local ? <Text style={styles.muted}>Not sent yet: saved on this phone</Text> : null}
          <Text style={styles.muted}>{[p.denomination, p.city?.name].filter(Boolean).join(" · ")}</Text>
        </View>
        {p.address ? <Text style={styles.body}>{p.address}</Text> : null}
        {p.lostReason && p.stage === "lost" ? <Text style={styles.body}>Lost: {p.lostReason}</Text> : null}
        {p.contact.name || p.contact.phone || p.contact.email ? (
          <View style={{ gap: space.sm }}>
            <Text style={[styles.body, font("600")]}>{p.contact.name ?? "Contact"}</Text>
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              {p.contact.phone ? <Button small variant="secondary" label={`Call ${p.contact.phone}`} onPress={() => void Linking.openURL(`tel:${p.contact.phone}`)} /> : null}
              {p.contact.phone ? <Button small variant="secondary" label="WhatsApp" onPress={() => void Linking.openURL(whatsapp(p.contact.phone!))} /> : null}
              {p.contact.email ? <Button small variant="secondary" label="Email" onPress={() => void Linking.openURL(`mailto:${p.contact.email}`)} /> : null}
            </View>
          </View>
        ) : null}
      </Card>

      {t ? (
        <Card title={`On Qrono: ${t.name}`}>
          <Text style={styles.body}>
            Plan: {t.plan === "trial" ? "Free trial" : t.plan ? t.plan[0]!.toUpperCase() + t.plan.slice(1) : "—"}
            {t.cycle ? ` (${t.cycle === "monthly" ? "monthly" : "yearly"})` : ""}
          </Text>
          {p.stage === "trial" && t.trialEndsAt ? <Text style={styles.body}>Trial ends {shortDate(t.trialEndsAt)} ({relative(t.trialEndsAt)})</Text> : null}
          {t.paidSince ? <Text style={styles.body}>Paying since {shortDate(t.paidSince)}</Text> : null}
          <Text style={styles.body}>Credited to: {t.creditedTo?.name ?? "No one yet"}</Text>
          {t.claimableUntil && !t.claimPending ? (
            <Notice kind="info">This church signed up without an agent code. If you brought them in, you can claim it until {shortDate(t.claimableUntil)}.</Notice>
          ) : null}
          {t.claimableUntil && !t.claimPending ? <Button small variant="secondary" label="Claim it" onPress={() => router.push({ pathname: "/claims", params: { email: p.contact.email ?? "" } })} /> : null}
          {t.claimPending ? <Notice kind="info">A claim for this church is waiting for a decision.</Notice> : null}
          {t.waitingForContact ? <ResendSetup id={p.id} /> : null}
        </Card>
      ) : null}

      {!t && !local ? (
        <View style={{ gap: space.sm }}>
          {p.stage === "lead" ? <Button label="Start 7-day trial" variant={panel === "trial" ? "secondary" : "primary"} onPress={() => setPanel(panel === "trial" ? null : "trial")} /> : null}
          {p.stage === "lead" ? <Button label="Mark lost" variant="secondary" onPress={() => setPanel(panel === "lost" ? null : "lost")} /> : null}
          {p.stage === "lost" ? <Simple label="Reopen" path={`/prospects/${p.id}/reopen`} onDone={updated} /> : null}
        </View>
      ) : null}
      {panel === "trial" && data ? <StartTrial detail={data} onDone={updated} /> : null}
      {panel === "lost" ? <MarkLost id={p.id} onDone={updated} /> : null}

      <AddActivity
        prospectId={id}
        onDone={(d) => {
          if (d) replace(d);
        }}
      />

      <Title>History</Title>
      {activities.length === 0 ? <Text style={styles.muted}>Nothing yet.</Text> : null}
      {activities.map((a) => (
        <View key={a.id} style={{ borderLeftWidth: 3, borderLeftColor: a.type === "follow_up" && !a.completedAt ? colors.brand : colors.border, paddingLeft: space.md, gap: 2 }}>
          <Text style={[styles.body, font("600")]}>
            {TYPE_LABEL[a.type]}
            <Text style={styles.muted}>
              {"  "}
              {a.id.startsWith("local:") ? "Not sent yet · " : ""}
              {a.type === "follow_up" && a.dueAt ? (a.completedAt ? `Done · was due ${shortDate(a.dueAt)}` : `Due ${relative(a.dueAt)} (${dateTime(a.dueAt)})`) : dateTime(a.occurredAt)}
              {a.author ? ` · ${a.author.name}` : ""}
            </Text>
          </Text>
          {a.body ? <Text style={styles.body}>{a.body}</Text> : null}
          {a.type === "follow_up" && !a.completedAt && !a.id.startsWith("local:") ? (
            <View style={{ alignSelf: "flex-start" }}>
              <Simple small label="Mark done" path={`/activities/${a.id}/done`} onDone={updated} />
            </View>
          ) : null}
        </View>
      ))}
    </Screen>
  );
}

/** A one-tap action that needs a connection. */
function Simple({ label, path, onDone, small }: { label: string; path: string; onDone: (d: ProspectDetail) => void; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        small={small}
        variant="secondary"
        label={label}
        busy={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            onDone(await api<ProspectDetail>(path, { body: {} }));
          } catch (err) {
            setError(err instanceof ApiError ? (err.code === "network" ? "This needs a connection." : err.message) : "That didn't work.");
          } finally {
            setBusy(false);
          }
        }}
      />
      <Notice>{error}</Notice>
    </>
  );
}

function ResendSetup({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "busy" | "sent" | string>("idle");
  return (
    <>
      <Notice kind="info">The church's contact hasn't chosen a password yet.</Notice>
      <Button
        small
        variant="secondary"
        label={state === "sent" ? "Link sent" : "Send the link again"}
        busy={state === "busy"}
        disabled={state === "sent"}
        onPress={async () => {
          setState("busy");
          try {
            await api(`/prospects/${id}/resend-setup`, { body: {} });
            setState("sent");
          } catch (err) {
            setState(err instanceof ApiError ? (err.code === "network" ? "This needs a connection." : err.message) : "That didn't work.");
          }
        }}
      />
      {state !== "idle" && state !== "busy" && state !== "sent" ? <Notice>{state}</Notice> : null}
    </>
  );
}

/** PRD §12.4: start the church's 7-day trial. Needs a connection: Qrono checks the church isn't already on it. */
function StartTrial({ detail, onDone }: { detail: ProspectDetail; onDone: (d: ProspectDetail) => void }) {
  const p = detail.prospect;
  const [first, ...rest] = (p.contact.name ?? "").replace(/^((pastor|rev(erend)?|dr|bishop|evangelist|apostle|prophet|deacon(ess)?|elder|mr|mrs|ms|miss)\.?\s+)+/i, "").trim().split(/\s+/);
  const [f, setF] = useState({ teamName: p.name, contactFirstName: first ?? "", contactLastName: rest.join(" "), contactEmail: p.contact.email ?? "", contactPhone: p.contact.phone ?? "" });
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; code?: string } | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    if (!consent) return setFields({ consent: "Confirm the contact agreed to Qrono setting up their team." });
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const res = await api<ProspectDetail>(`/prospects/${p.id}/start-trial`, { body: { ...f, consent: true } });
      writeCache(`prospect:${p.id}`, res);
      onDone(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setFields(err.fields);
        if (!Object.keys(err.fields).length) setError({ text: err.code === "network" ? "Starting a trial needs a connection. Try again when you have signal." : err.message, code: err.code });
      } else setError({ text: "That didn't work." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Start a 7-day trial">
      <Text style={styles.muted}>Qrono sets up the church's team, credits you, and emails the contact a link to choose a password. They become the team's Admin.</Text>
      {error ? <Notice>{error.text}</Notice> : null}
      {error?.code === "team_exists" ? <Button small variant="secondary" label="Claim it instead" onPress={() => router.push({ pathname: "/claims", params: { email: f.contactEmail } })} /> : null}
      <Field label="Team name" value={f.teamName} onChangeText={set("teamName")} error={fields.teamName} />
      <Field label="Contact's first name" value={f.contactFirstName} onChangeText={set("contactFirstName")} error={fields.contactFirstName} />
      <Field label="Last name" value={f.contactLastName} onChangeText={set("contactLastName")} error={fields.contactLastName} />
      <Field label="Contact's email" value={f.contactEmail} onChangeText={set("contactEmail")} keyboardType="email-address" autoCapitalize="none" error={fields.contactEmail} hint="The email they'll log in with. Check the spelling with them." />
      <Field label="Contact's phone (optional)" value={f.contactPhone} onChangeText={set("contactPhone")} keyboardType="phone-pad" />
      <Check label="They agreed to Qrono setting up their team and emailing them." value={consent} onChange={setConsent} error={fields.consent} />
      <Button label="Start trial" onPress={submit} busy={busy} />
    </Card>
  );
}

function MarkLost({ id, onDone }: { id: string; onDone: (d: ProspectDetail) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <Field label="Why didn't it work out?" value={reason} onChangeText={setReason} multiline placeholder="e.g. Not interested for now" />
      <Notice>{error}</Notice>
      <Button
        label="Mark lost"
        variant="danger"
        busy={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            onDone(await api<ProspectDetail>(`/prospects/${id}/lost`, { body: { reason } }));
          } catch (err) {
            setError(err instanceof ApiError ? (err.code === "network" ? "This needs a connection." : err.message) : "That didn't work.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

/** A visit, call, note or follow-up. Works offline: saved on the phone and sent later. */
function AddActivity({ prospectId, onDone }: { prospectId: string; onDone: (d: ProspectDetail | null) => void }) {
  const [type, setType] = useState<NewActivity["type"]>("visit");
  const [body, setBody] = useState("");
  const [when, setWhen] = useState<"tomorrow" | "3days" | "week">("tomorrow");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const save = async () => {
    if (type === "note" && !body.trim()) return setMessage({ kind: "error", text: "Write the note." });
    setBusy(true);
    setMessage(null);
    try {
      const res = await addActivity(prospectId, { type, body: body.trim() || undefined, ...(type === "follow_up" ? { dueAt: followUpAt(when) } : {}) });
      setBody("");
      setMessage({ kind: "success", text: res ? (type === "follow_up" ? "Follow-up set." : "Saved.") : "Saved on this phone. It'll be sent when you're back online." });
      onDone(res);
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ApiError ? err.message : "Couldn't save that." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Add to history">
      <Chips
        value={type}
        onChange={setType}
        options={[
          { value: "visit", label: "Visit" },
          { value: "call", label: "Call" },
          { value: "note", label: "Note" },
          { value: "follow_up", label: "Follow-up" },
        ]}
      />
      <Field label={type === "follow_up" ? "What to do" : "Notes"} value={body} onChangeText={setBody} multiline />
      {type === "follow_up" ? (
        <Chips
          label="When"
          value={when}
          onChange={setWhen}
          options={[
            { value: "tomorrow", label: "Tomorrow 10am" },
            { value: "3days", label: "In 3 days" },
            { value: "week", label: "Next week" },
          ]}
        />
      ) : null}
      {message ? <Notice kind={message.kind}>{message.text}</Notice> : null}
      <Button label={type === "follow_up" ? "Set follow-up" : "Save"} onPress={save} busy={busy} />
    </Card>
  );
}

