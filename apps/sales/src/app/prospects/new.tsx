import { router } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { Button, Check, Chips, Field, Notice, Screen, Title, styles } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { addLead, type NewLead } from "../../lib/sync";
import { useCached } from "../../lib/useCached";
import type { City } from "../../lib/types";

/** Log a church as a lead, usually during a visit. Works with no signal. */
export default function NewProspect() {
  const { data: cityData } = useCached<{ cities: City[] }>("cities", "/cities");
  const cities = cityData?.cities ?? [];
  const [f, setF] = useState({ name: "", denomination: "", address: "", contactName: "", contactPhone: "", contactEmail: "", note: "" });
  const [cityId, setCityId] = useState<string>("");
  const [visited, setVisited] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<{ id: string; name: string; owner: string }[] | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const hasContact = Boolean(f.contactName || f.contactPhone || f.contactEmail);

  const save = async (confirmDuplicate = false) => {
    if (f.name.trim().length < 2) return setFields({ name: "Enter the church's name." });
    if (hasContact && !consent) return setFields({ consent: "Confirm the contact agreed to be contacted by Qrono." });
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const body: NewLead = { ...f, cityId: cityId || null, visited, consent };
      const id = await addLead(body, confirmDuplicate);
      router.replace(`/prospects/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "possible_duplicate") {
        setDuplicates((err.data.duplicates as typeof duplicates) ?? []);
      } else if (err instanceof ApiError) {
        setFields(err.fields);
        if (!Object.keys(err.fields).length) setError(err.message);
      } else setError("Couldn't save the lead.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Notice>{error}</Notice>
      {duplicates && (
        <Notice kind="info">
          {`This church may already be in the CRM:\n${duplicates.map((d) => `• ${d.name}, with ${d.owner}`).join("\n")}\n\nCheck with your City Lead before adding it again.`}
        </Notice>
      )}
      {duplicates && <Button label="It's a different church: add it" onPress={() => save(true)} busy={busy} />}
      <Field label="Church name" value={f.name} onChangeText={set("name")} error={fields.name} />
      <Field label="Denomination (optional)" value={f.denomination} onChangeText={set("denomination")} />
      {cities.length > 0 ? (
        <Chips label="City" value={cityId} onChange={setCityId} options={[{ value: "", label: "Not set" }, ...cities.map((c) => ({ value: c.id, label: c.name }))]} />
      ) : (
        <Text style={styles.muted}>Cities appear here once your Head of Sales adds them.</Text>
      )}
      <Field label="Address (optional)" value={f.address} onChangeText={set("address")} />
      <Title>Contact</Title>
      <Field label="Name" value={f.contactName} onChangeText={set("contactName")} hint="Usually the pastor, church administrator or events lead." />
      <Field label="Phone" value={f.contactPhone} onChangeText={set("contactPhone")} keyboardType="phone-pad" autoComplete="tel" />
      <Field label="Email" value={f.contactEmail} onChangeText={set("contactEmail")} keyboardType="email-address" autoCapitalize="none" error={fields.contactEmail} />
      {hasContact && <Check label="They agreed to be contacted by Qrono." value={consent} onChange={setConsent} error={fields.consent} />}
      <Title>This visit</Title>
      <Check label="I visited them today" value={visited} onChange={setVisited} />
      <Field label="Notes (optional)" value={f.note} onChangeText={set("note")} multiline placeholder="Who you met, what they run, what they need" />
      <Button label="Save lead" onPress={() => save(false)} busy={busy} />
      <Text style={[styles.muted, { textAlign: "center", fontSize: 13 }]}>No signal? It's saved on this phone and sent when you're back online.</Text>
    </Screen>
  );
}
