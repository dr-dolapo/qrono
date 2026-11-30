import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, api } from "../lib/api";
import { formatTime } from "../lib/time";
import { colors, font } from "../theme";
import type { EventDetail } from "./types";
import { dismissKeyboardOnSwipe } from "../lib/keyboard";

const STEPS = [5, 10, 15, 20, 30, 45, 60];
const MORE = [75, 90, 120, 150, 180];

/**
 * Delay the start (D2): pick the new start time, choose whether to tell everyone, confirm.
 * The whole program moves with it. Telling everyone posts "Start delayed to 9:10 AM" in the
 * chat, which pushes to their phones; nobody is emailed.
 */
export function DelaySheet({ visible, data, now, onClose, onDelayed }: { visible: boolean; data: EventDetail; now: number; onClose(): void; onDelayed(d: EventDetail): void }) {
  const insets = useSafeAreaInsets();
  const tz = data.event.timezone;
  const start = Date.parse(data.event.startAt);
  const [more, setMore] = useState(false);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [tell, setTell] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only times that haven't passed: if it's already 10 minutes late, +5 isn't offered.
  const options = useMemo(() => (more ? [...STEPS, ...MORE] : STEPS).filter((m) => start + m * 60_000 > now), [more, start, now]);
  useEffect(() => {
    if (!visible) return;
    setMinutes(null);
    setMore(false);
    setTell(true);
    setError(null);
  }, [visible]);
  const chosen = minutes !== null && options.includes(minutes) ? minutes : (options[0] ?? null);
  const newStart = chosen !== null ? new Date(start + chosen * 60_000).toISOString() : null;

  async function delay() {
    if (!newStart) return;
    setBusy(true);
    setError(null);
    try {
      onDelayed(await api<EventDetail>(`/events/${encodeURIComponent(data.event.id)}/delay`, { body: { startAt: newStart, tell } }));
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delay the start. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <Text style={styles.title} accessibilityRole="header">
            Delay the start
          </Text>
          <Text style={styles.sub}>Planned for {formatTime(data.event.startAt, tz)}. Everything on the program moves with it.</Text>
          <Text style={styles.label}>New start</Text>
          <ScrollView {...dismissKeyboardOnSwipe} contentContainerStyle={styles.chips} style={{ maxHeight: 220 }}>
            {options.map((m) => {
              const on = m === chosen;
              return (
                <Pressable
                  key={m}
                  onPress={() => setMinutes(m)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${formatTime(new Date(start + m * 60_000).toISOString(), tz)}, ${m} minutes later`}
                  style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && { opacity: 0.8 }]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{formatTime(new Date(start + m * 60_000).toISOString(), tz)}</Text>
                </Pressable>
              );
            })}
            {!more ? (
              <Pressable onPress={() => setMore(true)} accessibilityRole="button" style={({ pressed }) => [styles.chip, pressed && { opacity: 0.8 }]}>
                <Text style={styles.chipText}>Later…</Text>
              </Pressable>
            ) : null}
          </ScrollView>
          <View style={styles.toggle}>
            <Text style={styles.toggleText}>Tell everyone on the program</Text>
            <Switch value={tell} onValueChange={setTell} trackColor={{ true: colors.accent, false: "#3a3f4c" }} thumbColor="#fff" accessibilityLabel="Tell everyone on the program" />
          </View>
          {tell ? <Text style={styles.hint}>A “Start delayed” message goes in the event chat, with a notification. No email.</Text> : null}
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Pressable
            onPress={delay}
            disabled={busy || !newStart}
            accessibilityRole="button"
            style={({ pressed }) => [styles.go, (busy || !newStart) && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.goText}>
              {busy ? "Delaying…" : newStart && chosen !== null ? `Start at ${formatTime(newStart, tz)} · ${chosen} min later` : "Choose a time"}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#101116", borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: "#2f3240", paddingHorizontal: 20, paddingTop: 10, gap: 14 },
  handle: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: "#3a3f4c" },
  title: { color: colors.text, fontSize: 20, ...font("800") },
  sub: { color: colors.muted, fontSize: 14, lineHeight: 20, ...font("400") },
  label: { color: colors.muted, fontSize: 12, letterSpacing: 0.9, textTransform: "uppercase", ...font("700") },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minWidth: 64, height: 42, paddingHorizontal: 14, borderRadius: 21, borderWidth: 1, borderColor: colors.border, backgroundColor: "#16171d", alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: "#fff", borderColor: "#fff" },
  chipText: { color: colors.text, fontSize: 14, ...font("700") },
  chipTextOn: { color: "#460976" },
  toggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
  toggleText: { color: colors.text, fontSize: 15, ...font("600") },
  hint: { color: colors.muted, fontSize: 12, marginTop: -8, ...font("400") },
  error: { color: colors.danger, fontSize: 14, ...font("500") },
  go: { height: 50, borderRadius: 25, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  goText: { color: "#fff", fontSize: 16, ...font("700") },
});
