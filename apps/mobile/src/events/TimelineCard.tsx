import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CalendarIcon, ProfileIcon } from "../components/TabIcons";
import { formatDuration, formatTime } from "../lib/time";
import { colors, font, radius, space } from "../theme";
import type { EventStatus, MyEvent } from "./types";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

/** Stage colours for the little label: the same ones the website uses. */
const STAGE: Record<EventStatus, { label: string; bg: string; fg: string }> = {
  draft: { label: "Draft", bg: "#272b36", fg: "#c3c8d4" },
  review: { label: "In review", bg: "#3a2c12", fg: "#ffd57a" },
  approved: { label: "Approved", bg: "#1f3a24", fg: "#8fe3a6" },
  live: { label: "Live now", bg: colors.liveSurface, fg: colors.live },
  past: { label: "Done", bg: "#1b1d24", fg: "#a3a9b6" },
};

const FACE_COLOURS = ["#2bb5a0", "#4a9be8", "#e89a20", "#a44be9", "#e8607a", "#5c6ac4"];
/** The same person always gets the same colour, picked from their name (as on the website). */
function faceColour(name: string) {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FACE_COLOURS[h % FACE_COLOURS.length]!;
}

/** "in 1 h 54 min" for the next event within a day; nothing further out. */
export function startsIn(startAt: string, now: number): string | null {
  const mins = Math.ceil((Date.parse(startAt) - now) / 60_000);
  if (mins > 24 * 60) return null;
  if (mins <= 0) return "starting now";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `in ${h} h ${String(m).padStart(2, "0")} min` : `in ${m} min`;
}

/** "Ran 2 h 8 min · 8 min over" from when it actually started and ended. */
function ranLine(e: MyEvent): string {
  if (!e.ran) return "Ended";
  const took = minutesBetween(e.ran.startAt, e.ran.endAt);
  const diff = took - minutesBetween(e.startAt, e.endAt);
  const verdict = diff === 0 ? "on time" : diff > 0 ? `${formatDuration(diff)} over` : `${formatDuration(-diff)} early`;
  return `Ran ${formatDuration(took)} · ${verdict}`;
}

/**
 * One program on the Events timeline (Luma-style): time, name, team, items and people,
 * its stage, a few faces, and your own part. What needs you (an approval, a reply) comes first.
 */
export function TimelineCard({
  event: e,
  countdown,
  selected = false,
  onPress,
}: {
  event: MyEvent;
  countdown: string | null;
  selected?: boolean;
  onPress?: () => void;
}) {
  const past = e.status === "past";
  const needsReply = e.myResponse === "pending" && (e.status === "approved" || e.status === "live");
  const stage = e.awaitingMyApproval ? { label: "Needs your approval", bg: STAGE.review.bg, fg: STAGE.review.fg } : STAGE[e.status];
  const faces = (e.faces ?? []).slice(0, 3);
  const extra = (e.participantCount ?? 0) - faces.length;
  const time = e.taskCount ? `${formatTime(e.startAt, e.timezone)} – ${formatTime(e.endAt, e.timezone)}` : formatTime(e.startAt, e.timezone);
  const meta = past
    ? ranLine(e)
    : e.taskCount === undefined
      ? null
      : e.taskCount
        ? `${plural(e.taskCount, "item")} · ${plural(e.participantCount ?? 0, "person", "people")}`
        : "No agenda yet";
  const mine = e.myPart ?? (e.myNextTask ? { title: e.myNextTask.title, count: 1 } : null);

  return (
    <Pressable
      onPress={onPress ?? (() => router.push({ pathname: "/events/[id]", params: { id: e.id, team: e.team.name } }))}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityHint="Opens the event's program"
      style={({ pressed }) => [styles.card, selected && styles.selected, pressed && styles.pressed]}
    >
      <Text style={styles.time}>
        {time}
        {e.status === "live" ? <Text style={styles.live}> · On now</Text> : countdown ? <Text style={styles.soon}> · {countdown}</Text> : null}
      </Text>
      <Text style={styles.name} numberOfLines={2}>
        {e.name}
      </Text>
      <View style={styles.line}>
        <ProfileIcon color={colors.muted} size={15} />
        <Text style={styles.lineText} numberOfLines={1}>
          {e.team.name}
        </Text>
      </View>
      {meta ? (
        <View style={styles.line}>
          <CalendarIcon color={colors.muted} size={15} />
          <Text style={styles.lineText}>{meta}</Text>
        </View>
      ) : null}
      <View style={styles.tags}>
        <View style={[styles.stage, { backgroundColor: stage.bg }]}>
          {e.status === "live" ? <View style={styles.liveDot} /> : null}
          <Text style={[styles.stageText, { color: stage.fg }]}>{stage.label}</Text>
        </View>
        {faces.length ? (
          <View style={styles.faces} accessible accessibilityLabel={`${plural(e.participantCount ?? faces.length, "person", "people")} on the program`}>
            {faces.map((n, i) => (
              <View key={`${n}-${i}`} style={[styles.face, { backgroundColor: faceColour(n), marginLeft: i ? -6 : 0 }]}>
                <Text style={styles.faceText}>{n.trim().charAt(0).toUpperCase()}</Text>
              </View>
            ))}
            {extra > 0 ? <Text style={styles.more}>+{extra}</Text> : null}
          </View>
        ) : null}
      </View>
      {needsReply ? (
        <Text style={styles.attention}>Please confirm you can take part</Text>
      ) : mine ? (
        <View style={styles.mine}>
          <Text style={styles.mineText} numberOfLines={1}>
            {past ? "You were on" : "You're on"}: {mine.title}
            {mine.count > 1 ? ` +${mine.count - 1}` : ""}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#16171d", borderColor: "#23252e", borderWidth: 1, borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 14 },
  selected: { backgroundColor: "#1a1227", borderColor: colors.accent, borderWidth: 1.5 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  time: { color: colors.muted, fontSize: 14, ...font("500"), fontVariant: ["tabular-nums"] },
  soon: { color: "#c48cff", ...font("600") },
  live: { color: colors.live, ...font("600") },
  name: { color: colors.text, fontSize: 17, lineHeight: 22, marginTop: 4, ...font("700") },
  line: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 5 },
  lineText: { flex: 1, color: colors.muted, fontSize: 14, ...font("400") },
  tags: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: space.md },
  stage: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 7 },
  stageText: { fontSize: 12, ...font("700") },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.live },
  faces: { flexDirection: "row", alignItems: "center" },
  face: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: "#16171d", alignItems: "center", justifyContent: "center" },
  faceText: { color: "#fff", fontSize: 9, ...font("800") },
  more: { color: colors.muted, fontSize: 12, marginLeft: 6, ...font("600") },
  mine: { alignSelf: "flex-start", maxWidth: "100%", marginTop: 10, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, backgroundColor: "#2a1d45" },
  mineText: { color: "#e9d8ff", fontSize: 13, ...font("700") },
  attention: { color: colors.warningText, fontSize: 14, marginTop: 10, ...font("600") },
});
