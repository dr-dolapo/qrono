import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { TextField } from "../../components/TextField";
import { ApiError, api } from "../../lib/api";
import { useKeyboardHeight, dismissKeyboardOnSwipe } from "../../lib/keyboard";
import { deviceTimeZone, formatTime, fromZoned, toZoned } from "../../lib/time";
import { WhenPicker } from "../../program/WhenPicker";
import { colors, font } from "../../theme";

interface Team {
  id: string;
  name: string;
  timezone: string;
  clockFormat: "12h" | "24h";
  role: "approver" | "admin" | "member";
  status: string;
}

/**
 * Admins and Planners start a program from the + on the Events tab: a name, a date and a
 * start time. Then straight into the program builder, where the items can be just titles.
 */
/**
 * The start a new program opens with: 9 AM on a future day chosen on the Events tab, otherwise
 * the next quarter hour at least an hour from now (in the given time zone).
 */
function defaultStart(tz: string, picked: string | null): { day: string; minutes: number } {
  const z = toZoned(new Date(Date.now() + 60 * 60_000).toISOString(), tz);
  const soon = { day: z.day, minutes: Math.min(Math.ceil(z.minutes / 15) * 15, 23 * 60 + 45) };
  return picked && picked > soon.day ? { day: picked, minutes: 9 * 60 } : soon;
}

interface Occurrence {
  serviceId: string;
  name: string;
  date: string;
  times: string[];
  startAts: string[];
  eventId: string | null;
}
interface Regular {
  organisationType: "church" | "company" | "other" | null;
  upcoming: Occurrence[];
}

/** "7:00, 9:00 and 11:00 AM" from a day's start times. */
function timesText(startAts: string[], tz: string) {
  const list = startAts.map((s) => formatTime(s, tz));
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

export default function NewProgram() {
  // The day chosen on the Events tab (9 AM), but never a time that has passed: today, it's the
  // next quarter hour at least an hour away.
  const params = useLocalSearchParams<{ day?: string }>();
  const keyboard = useKeyboardHeight();
  const insets = useSafeAreaInsets();
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const picked = params.day && /^\d{4}-\d{2}-\d{2}$/.test(params.day) ? params.day : null;
  // The right default from the very first frame (in the phone's time zone until the team's is
  // known), so the time wheels never have to jump from a placeholder when the screen opens.
  const [day, setDay] = useState(() => defaultStart(deviceTimeZone(), picked).day);
  const [minutes, setMinutes] = useState(() => defaultStart(deviceTimeZone(), picked).minutes);
  const touched = useRef(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ teams: Team[] }>("/teams")
      .then(({ teams: all }) => {
        const mine = all.filter((t) => t.status === "active" && (t.role === "approver" || t.role === "admin"));
        setTeams(mine);
        setTeamId((id) => id ?? mine[0]?.id ?? null);
      })
      .catch(() => setError("Couldn't load your teams. Check your connection."));
  }, []);
  const team = teams.find((t) => t.id === teamId) ?? null;
  // The team's regular services: the next of each comes first, one tap to plan it.
  const [regular, setRegular] = useState<Regular | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  useEffect(() => {
    setRegular(null);
    if (!teamId) return;
    api<Regular>(`/teams/${encodeURIComponent(teamId)}/regular-services`)
      .then(setRegular)
      .catch(() => setRegular(null));
  }, [teamId]);
  const seen = new Set<string>();
  const next = (regular?.upcoming ?? []).filter((o) => !seen.has(o.serviceId) && seen.add(o.serviceId)).slice(0, 4);
  const word = regular?.organisationType === "church" || !regular?.organisationType ? "service" : "meeting";
  async function planRegular(o: Occurrence) {
    if (!team) return;
    if (o.eventId) return router.replace({ pathname: "/events/[id]", params: { id: o.eventId, team: team.name } });
    setPlanning(`${o.serviceId}|${o.date}`);
    setError(null);
    try {
      const { event } = await api<{ event: { id: string } }>(`/teams/${encodeURIComponent(team.id)}/events`, {
        body: { name: o.name, startAt: o.startAts[0], alsoAt: o.startAts.slice(1), regularServiceId: o.serviceId },
      });
      router.replace({ pathname: "/events/[id]", params: { id: event.id, team: team.name } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the program. Please try again.");
      setPlanning(null);
    }
  }
  const tz = team?.timezone ?? deviceTimeZone();
  // The earliest start that can be picked: now, on the quarter hour, in the team's time zone.
  const now = toZoned(new Date().toISOString(), tz);
  const earliest = { day: now.day, minutes: Math.ceil((now.minutes + 1) / 15) * 15 };
  // Once the team (and its time zone) is known, set a sensible default unless it's been changed.
  useEffect(() => {
    if (touched.current) return;
    const target = defaultStart(tz, picked);
    setDay(target.day);
    setMinutes(target.minutes);
  }, [tz, picked]);
  const choose = (d: string, m: number) => {
    touched.current = true;
    // A past day or time snaps to the earliest one that's still to come.
    if (d < earliest.day || (d === earliest.day && m < earliest.minutes)) {
      setDay(earliest.day);
      setMinutes(Math.min(earliest.minutes, 23 * 60 + 45));
    } else {
      setDay(d);
      setMinutes(m);
    }
  };

  async function create() {
    if (!team) return;
    if (!name.trim()) return setErrors({ name: "Give the program a name." });
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const { event } = await api<{ event: { id: string } }>(`/teams/${encodeURIComponent(team.id)}/events`, {
        body: { name: name.trim(), startAt: fromZoned(day, minutes, team.timezone) },
      });
      router.replace({ pathname: "/events/[id]", params: { id: event.id, team: team.name } });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields);
        setError(err.fields.startAt ?? (Object.keys(err.fields).length ? null : err.message));
      } else setError("Couldn't create the program. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={8} style={styles.headerSide}>
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
        <Text style={styles.headerTitle} accessibilityRole="header">
          New program
        </Text>
        <View style={styles.headerSide} />
      </View>
      <View style={{ flex: 1 }}>
        <ScrollView {...dismissKeyboardOnSwipe} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {next.length ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.label}>Your regular {word}s</Text>
              {next.map((o, i) => {
                const key = `${o.serviceId}|${o.date}`;
                const day = new Date(`${o.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
                return (
                  <Pressable
                    key={key}
                    onPress={() => void planRegular(o)}
                    disabled={planning !== null}
                    accessibilityRole="button"
                    accessibilityHint={o.eventId ? "Opens the program" : "Creates the program"}
                    style={({ pressed }) => [styles.next, i === 0 && styles.nextFirst, pressed && { opacity: 0.85 }]}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Text style={styles.nextName}>{o.name}</Text>
                        {i === 0 ? <Text style={styles.nextTag}>Next</Text> : null}
                        {o.startAts.length > 1 ? <Text style={styles.nextQuiet}>{o.startAts.length} {word}s</Text> : null}
                      </View>
                      <Text style={styles.nextWhen}>
                        {day} · {timesText(o.startAts, team?.timezone ?? tz)}
                        {o.eventId ? " · Already planned" : ""}
                      </Text>
                    </View>
                    {planning === key ? <ActivityIndicator color={colors.muted} size="small" /> : <Text style={styles.nextGo}>›</Text>}
                  </Pressable>
                );
              })}
              <Text style={[styles.label, { marginTop: 10 }]}>Or a different program</Text>
            </View>
          ) : null}
          <TextField label="Name" value={name} onChangeText={setName} placeholder="Sunday Service" error={errors.name} autoFocus={!next.length} returnKeyType="done" maxLength={120} />
          {teams.length > 1 ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.label}>Team</Text>
              <View style={styles.chips}>
                {teams.map((t) => (
                  <Pressable
                    key={t.id}
                    onPress={() => setTeamId(t.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: t.id === teamId }}
                    style={[styles.chip, t.id === teamId && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, t.id === teamId && { color: "#fff" }]}>{t.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          <WhenPicker day={day} minutes={minutes} onChange={choose} clock={team?.clockFormat} earliest={earliest} />
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Text style={styles.hint}>
            Next you’ll list what’s on the program. Timing and people can come later; they’re needed before it’s sent out.
            {team && team.timezone ? ` Times are in ${team.name}’s time zone.` : ""}
          </Text>
        </ScrollView>
        {/* Full width at the bottom, above the keyboard: room for "Creating program…". */}
        <View style={[styles.bottom, { paddingBottom: keyboard ? keyboard + 12 : Math.max(insets.bottom, 12) }]}>
          <Pressable
            onPress={create}
            disabled={busy || !team || !name.trim()}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || !team || !name.trim(), busy }}
            style={({ pressed }) => [styles.create, (busy || !team || !name.trim()) && styles.createOff, pressed && { opacity: 0.85 }]}
          >
            {busy ? <ActivityIndicator color="#fff" size="small" /> : null}
            <Text style={[styles.createText, !name.trim() && { color: "#8d7bb0" }]}>{busy ? "Creating program…" : "Create program"}</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#000" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8 },
  headerSide: { width: 96 },
  cancel: { color: colors.text, fontSize: 16, ...font("500") },
  headerTitle: { flex: 1, textAlign: "center", color: colors.text, fontSize: 17, ...font("700") },
  bottom: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#1c1d24", backgroundColor: "#000" },
  create: { height: 52, borderRadius: 26, backgroundColor: colors.accent, flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  // Off until the program has a name.
  createOff: { backgroundColor: "#2a1d40" },
  createText: { color: "#fff", fontSize: 16, ...font("700") },
  body: { padding: 20, gap: 20 },
  label: { color: colors.muted, fontSize: 13, ...font("600") },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, justifyContent: "center", backgroundColor: "#16171d" },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14, ...font("600") },
  error: { color: colors.danger, fontSize: 14, ...font("500") },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19, ...font("400") },
  next: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: "#23242b", backgroundColor: "#0e0f13" },
  nextFirst: { borderColor: "#4b2a6b", backgroundColor: "#14101c" },
  nextName: { color: colors.text, fontSize: 16, ...font("700"), flexShrink: 1 },
  nextTag: { color: "#dcbcfa", backgroundColor: "rgba(179,108,240,0.18)", fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: "hidden", ...font("600") },
  nextQuiet: { color: "#c9cad1", backgroundColor: "#1f2027", fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: "hidden", ...font("600") },
  nextWhen: { color: colors.muted, fontSize: 13, ...font("400") },
  nextGo: { color: "#6b6e78", fontSize: 24, ...font("400") },
});
