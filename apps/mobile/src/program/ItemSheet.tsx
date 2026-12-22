import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useKeyboardHeight, dismissKeyboardOnSwipe } from "../lib/keyboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { EventDetail } from "../events/types";
import { colors, font } from "../theme";
import { OFF_APP_GREY } from "../components/Who";
import { keysFor, personKey, whoRef, type TeamPerson } from "./people";

type Task = EventDetail["tasks"][number];

/** The lengths an item can have (the same list as the web and the API). */
const QUICK = [5, 10, 15, 20, 30, 45, 60, 90];
const ALL = [...Array.from({ length: 15 }, (_, i) => i + 1), ...Array.from({ length: 9 }, (_, i) => 20 + i * 5), 75, 90, 105, 120];

export interface ItemChanges {
  /** Which item; set when the iPad panel saves an item as you move to the next one. */
  taskId?: string;
  title: string;
  durationMinutes: number | null;
  stageId: string | null;
  who: TeamPerson[];
}

/**
 * One item, in a sheet: its title, its length (quick chips, or none yet) and who runs it
 * (the team's people, or a new guest). In a draft, length and who can stay empty for now.
 * Saved when it closes ("Done", a swipe down or tapping outside).
 *
 * On iPad in landscape (`inline`), the same editor sits in a panel beside the agenda instead of a
 * sheet: tapping another item saves this one and shows that one.
 */
export function ItemSheet(props: {
  detail: EventDetail;
  task: Task | null;
  people: TeamPerson[];
  /** Someone else with this item open, e.g. "Ada". */
  alsoEditing: string | null;
  onAddGuest(name: string, email: string | null): Promise<TeamPerson>;
  onSave(changes: ItemChanges): Promise<void>;
  onDelete(): Promise<void>;
  onClose(): void;
  inline?: boolean;
  /** A day with several services: who this edit is for, e.g. "all 3 services" or "the 9:00 service". */
  scope?: { label: string; all: boolean } | null;
}) {
  const { detail, task, people } = props;
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // The sheet sits above the keyboard and never reaches under the status bar.
  const keyboard = useKeyboardHeight();
  const [title, setTitle] = useState("");
  const [length, setLength] = useState<number | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // iPad panel: moving to another item saves the one you were on, if it changed.
  const latest = useRef<{ id: string; original: Task; values: ItemChanges } | null>(null);
  useEffect(() => {
    const prev = latest.current;
    if (props.inline && prev && prev.id !== task?.id) {
      const v = prev.values;
      const o = prev.original;
      const changed = v.title.trim() && (v.title.trim() !== o.title || v.durationMinutes !== o.durationMinutes || v.stageId !== o.stageId || v.who.map(personKey).sort().join() !== keysFor(detail, o.assigneeIds).sort().join());
      if (changed) void props.onSave({ ...v, title: v.title.trim(), taskId: prev.id }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id]);

  // Fresh values each time an item opens.
  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setLength(task.durationMinutes);
    setStageId(task.stageId);
    setChosen(keysFor(detail, task.assigneeIds));
    setSearch("");
    setError(null);
    // Only when a different item opens, not when the program refreshes underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id]);

  // Everyone on the team, plus anyone already on this program who isn't on the list (yet).
  const options = useMemo(() => {
    const byKey = new Map(people.map((p) => [personKey(p), p]));
    for (const p of detail.participants) {
      const key = p.userId ? `u:${p.userId}` : p.contactId ? `c:${p.contactId}` : null;
      if (!key || byKey.has(key)) continue;
      byKey.set(key, p.userId ? { kind: "member", userId: p.userId, name: p.name, email: p.email ?? "" } : { kind: "contact", contactId: p.contactId!, name: p.name, email: p.email });
    }
    return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [people, detail.participants]);
  // Nobody is listed until you type: matches on first name, last name, full name or email, as you type.
  const q = search.trim().toLowerCase();
  const matches = (p: TeamPerson) => {
    const words = q.split(/\s+/).filter(Boolean);
    const hay = [p.name.toLowerCase(), ...p.name.toLowerCase().split(/\s+/), (p.email ?? "").toLowerCase()];
    return words.every((w) => hay.some((h) => h.startsWith(w) || (w.length > 2 && h.includes(w))));
  };
  const shown = q ? options.filter((p) => !chosen.includes(personKey(p)) && matches(p)).slice(0, 8) : [];
  const picked = options.filter((p) => chosen.includes(personKey(p)));
  const exact = options.some((p) => p.name.toLowerCase() === q || (p.email ?? "").toLowerCase() === q);
  // Only once this item's own values have loaded (the title matches what it opened with or was typed).
  if (task && (latest.current?.id === task.id || title === task.title)) {
    latest.current = { id: task.id, original: latest.current?.id === task.id ? latest.current.original : task, values: { title, durationMinutes: length, stageId, who: options.filter((p) => chosen.includes(personKey(p))) } };
  }

  async function close() {
    if (!task) return props.onClose();
    if (!title.trim()) return setError("Give this item a title.");
    // Closes straight away; the item saves in the background (the program shows it at once).
    latest.current = null;
    void props.onSave({ title: title.trim(), durationMinutes: length, stageId, who: options.filter((p) => chosen.includes(personKey(p))) }).catch(() => undefined);
    props.onClose();
  }

  async function addGuest() {
    const name = search.trim();
    if (name.length < 2) return;
    try {
      const person = await props.onAddGuest(name, null);
      setChosen((c) => [...new Set([...c, personKey(person)])]);
      setSearch("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add them. Please try again.");
    }
  }

  const toggle = (key: string) => setChosen((c) => (c.includes(key) ? c.filter((k) => k !== key) : [...c, key]));
  // One scrolling line: the common lengths first, then the rest.
  const lengths = [...QUICK, ...ALL.filter((m) => !QUICK.includes(m))];

  const own = task?.ownFields ?? [];
  const OWN_WORDS: Record<string, string> = { title: "title", description: "notes", duration: "length", who: "who runs it" };
  const content = (
    <>
            {props.scope ? (
              <View style={styles.scopeWrap}>
                <Text style={styles.scopeTag}>Editing for {props.scope.label}</Text>
                {!props.scope.all && own.length ? (
                  <Text style={styles.scopeNote}>
                    This service has its own {own.map((f) => OWN_WORDS[f] ?? f).join(" and ")} here. Changes on All leave {own.length > 1 ? "them" : "it"} as {own.length > 1 ? "they are" : "it is"}.
                  </Text>
                ) : null}
                {!props.scope.all && task && !task.linkKey ? <Text style={styles.scopeNote}>Only this service has this part.</Text> : null}
              </View>
            ) : null}
            <View style={styles.titleRow}>
              <TextInput
                value={title}
                onChangeText={setTitle}
                style={styles.title}
                placeholder="What's this item?"
                placeholderTextColor={colors.muted}
                selectionColor={colors.accent}
                accessibilityLabel="Title"
                maxLength={120}
                multiline
                blurOnSubmit
              />
              <Pressable onPress={close} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.done, pressed && { opacity: 0.8 }]}>
                <Text style={styles.doneText}>{busy ? "Saving…" : "Done"}</Text>
              </Pressable>
            </View>
            {props.alsoEditing ? <Text style={styles.also}>{props.alsoEditing} has this item open too. The last change saved wins.</Text> : null}
            {error ? (
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}

            <ScrollView {...dismissKeyboardOnSwipe} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 18, paddingBottom: 8 }}>
              <View style={{ gap: 10 }}>
                <Text style={styles.label}>Length (minutes)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.lengthRow} style={{ marginHorizontal: -20 }}>
                  <Chip label="None yet" on={length === null} onPress={() => setLength(null)} />
                  {lengths.map((m) => (
                    <Chip key={m} label={String(m)} on={length === m} onPress={() => setLength(m)} />
                  ))}
                </ScrollView>
              </View>

              {detail.stages.length > 0 ? (
                <View style={{ gap: 10 }}>
                  <Text style={styles.label}>Stage</Text>
                  <View style={styles.chips}>
                    <Chip label="All stages" on={stageId === null} onPress={() => setStageId(null)} />
                    {detail.stages.map((s) => (
                      <Chip key={s.id} label={s.name} on={stageId === s.id} onPress={() => setStageId(s.id)} />
                    ))}
                  </View>
                </View>
              ) : null}

              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Who runs it</Text>
                {picked.length ? (
                  <View style={styles.chips}>
                    {picked.map((p) => (
                      <Pressable
                        key={personKey(p)}
                        onPress={() => toggle(personKey(p))}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${p.name}`}
                        style={({ pressed }) => [styles.pickedChip, pressed && { opacity: 0.8 }]}
                      >
                        <Text style={styles.pickedText}>{p.name}</Text>
                        <Text style={styles.pickedX}>✕</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Type a name or email"
                  placeholderTextColor={colors.muted}
                  selectionColor={colors.accent}
                  style={styles.search}
                  accessibilityLabel="Search people"
                  returnKeyType="done"
                />
                {q && !exact && search.trim().length >= 2 ? (
                  <Pressable onPress={addGuest} accessibilityRole="button" style={({ pressed }) => [styles.person, pressed && { opacity: 0.7 }]}>
                    <View style={[styles.avatar, { backgroundColor: "#1d1430" }]}>
                      <Text style={styles.avatarText}>+</Text>
                    </View>
                    <Text style={[styles.personName, { color: "#c48cff" }]}>Add “{search.trim()}” as a guest</Text>
                  </Pressable>
                ) : null}
                {!q ? <Text style={styles.searchHint}>Find someone on the team by first name, last name or email, or add a guest.</Text> : null}
                {q && shown.length === 0 && exact ? <Text style={styles.searchHint}>Already chosen.</Text> : null}
                {shown.map((p) => {
                  const key = personKey(p);
                  const on = chosen.includes(key);
                  return (
                    <Pressable
                      key={key}
                      onPress={() => toggle(key)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      style={({ pressed }) => [styles.person, pressed && { opacity: 0.7 }]}
                    >
                      {/* A picture only for people on Qrono; everyone else keeps the space, so names line up. */}
                      {p.kind === "contact" ? (
                        <View style={styles.avatarNone} />
                      ) : (
                        <View style={styles.avatar}>
                          <Text style={styles.avatarText}>{initials(p.name)}</Text>
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.personName, p.kind === "contact" && { color: OFF_APP_GREY }]}>{p.name}</Text>
                        {p.kind === "contact" ? <Text style={styles.personSub}>{p.email ? "Not on Qrono yet · gets their part by email" : "Not on Qrono yet · no email"}</Text> : null}
                      </View>
                      <View style={[styles.check, on && styles.checkOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                onPress={() =>
                  Alert.alert("Delete this item?", `“${task?.title ?? ""}” comes off the program.`, [
                    { text: "Cancel", style: "cancel" },
                    { text: "Delete", style: "destructive", onPress: () => void props.onDelete().then(props.onClose) },
                  ])
                }
                accessibilityRole="button"
                style={styles.deleteRow}
              >
                <Text style={styles.deleteText}>Delete item</Text>
              </Pressable>
            </ScrollView>
    </>
  );

  if (props.inline) {
    return (
      <View style={[styles.panel, keyboard ? { paddingBottom: keyboard } : null]}>
        {task ? (
          content
        ) : (
          <View style={styles.panelEmpty}>
            <Text style={styles.panelEmptyTitle}>Tap an item to edit it</Text>
            <Text style={styles.searchHint}>Its length and who runs it show here, beside the agenda.</Text>
          </View>
        )}
      </View>
    );
  }

  return (
    <Modal visible={!!task} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Save and close" />
        <View style={[styles.sheetWrap, { marginBottom: keyboard }]} pointerEvents="box-none">
          <View style={[styles.sheet, { paddingBottom: keyboard ? 12 : insets.bottom + 16, maxHeight: height - insets.top - 24 - keyboard }]}>
            <View style={styles.handle} />
            {content}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress(): void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && { opacity: 0.8 }]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/** Who runs it, as the API takes it: `who`, or no one yet. */
export const whoBody = (who: TeamPerson[]) => (who.length ? { who: who.map(whoRef) } : { assigneeIds: [] });

const styles = StyleSheet.create({
  scopeWrap: { gap: 8, marginBottom: 10 },
  scopeTag: { alignSelf: "flex-start", color: "#dcbcfa", backgroundColor: "rgba(179,108,240,0.16)", fontSize: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: "hidden", ...font("600") },
  scopeNote: { color: "#e9d9a6", backgroundColor: "#1c1606", borderColor: "#4d3a07", borderWidth: 1, borderRadius: 12, padding: 10, fontSize: 13, lineHeight: 18, overflow: "hidden", ...font("400") },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  // iPad panel beside the agenda.
  panel: { flex: 1, backgroundColor: "#0b0b10", borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, borderBottomWidth: 0, borderColor: "#1b1d24", paddingHorizontal: 20, paddingTop: 18, gap: 14, overflow: "hidden" },
  panelEmpty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 24 },
  panelEmptyTitle: { color: colors.text, fontSize: 17, ...font("700") },
  sheetWrap: { justifyContent: "flex-end" },
  sheet: { backgroundColor: "#101116", borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: "#2f3240", paddingHorizontal: 20, paddingTop: 10, gap: 14 },
  handle: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: "#3a3f4c" },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  title: { flex: 1, color: colors.text, fontSize: 22, paddingVertical: 4, ...font("800") },
  done: { height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: colors.accent, justifyContent: "center" },
  doneText: { color: "#fff", fontSize: 15, ...font("700") },
  also: { color: "#bfe9f5", fontSize: 13, ...font("500") },
  error: { color: colors.danger, fontSize: 14, ...font("500") },
  label: { color: colors.muted, fontSize: 12, letterSpacing: 0.9, textTransform: "uppercase", ...font("700") },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  lengthRow: { flexDirection: "row", gap: 8, paddingHorizontal: 20 },
  pickedChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingLeft: 12, paddingRight: 10, borderRadius: 18, backgroundColor: "#2a1d40", borderWidth: 1, borderColor: "#4a3a6b" },
  pickedText: { color: colors.text, fontSize: 14, ...font("600") },
  pickedX: { color: "#c48cff", fontSize: 12, ...font("700") },
  searchHint: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingVertical: 6, ...font("400") },
  chip: { minWidth: 48, height: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: "#16171d", alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14, ...font("600") },
  chipTextOn: { color: "#fff" },
  search: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: "#0b0c10", paddingHorizontal: 12, color: colors.text, fontSize: 15, ...font("400") },
  person: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#1c1d24" },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#1d1430", alignItems: "center", justifyContent: "center" },
  avatarNone: { width: 32, height: 32 },
  avatarText: { color: "#c48cff", fontSize: 12, ...font("700") },
  personName: { color: colors.text, fontSize: 15, ...font("500") },
  personSub: { color: colors.muted, fontSize: 12, ...font("400") },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: "#3a3f4c", alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: "#fff", fontSize: 13, ...font("800") },
  deleteRow: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  deleteText: { color: colors.danger, fontSize: 15, ...font("600") },
});
