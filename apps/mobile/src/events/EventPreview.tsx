import { router } from "expo-router";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { StatusPill } from "../components/StatusPill";
import { GuestKey, WhoText, guestNames, whoOf } from "../components/Who";
import { dismissKeyboardOnSwipe } from "../lib/keyboard";
import { formatDuration, formatRange, formatTime, shortCountdown } from "../lib/time";
import { eventCheckEvery, useCachedApi } from "../lib/useCachedApi";
import { colors, font, space } from "../theme";
import type { EventDetail, MyEvent } from "./types";

/**
 * iPad: the chosen event's program beside the Events list (read-only), with Open to go in.
 * Uses the same saved copy as the event screen, so opening it afterwards is instant.
 */
export function EventPreview({ event, now }: { event: MyEvent; now: number }) {
  const { data, loading, error } = useCachedApi<EventDetail>(`/events/${encodeURIComponent(event.id)}`, `event:${event.id}`, (d) => eventCheckEvery(d?.event));
  const tz = event.timezone;
  const startsLater = Date.parse(event.startAt) > now && event.status !== "past" && event.status !== "live";
  const meId = data?.me.participant?.id ?? null;
  const approvedBy = data && (data.event.status === "approved" || data.event.status === "live") ? data.approvers.filter((a) => a.approvedAt).sort((a, b) => b.approvedAt!.localeCompare(a.approvedAt!))[0] : undefined;
  const approval = approvedBy ? { name: approvedBy.name, at: formatTime(approvedBy.approvedAt!, tz) } : null;
  return (
    <View style={styles.pane}>
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={styles.pillRow}>
            <StatusPill status={event.status} />
            {startsLater ? <Text style={styles.countdown}>Starts {shortCountdown(event.startAt, now)}</Text> : null}
          </View>
          <Text style={styles.name} numberOfLines={2} accessibilityRole="header">
            {event.name}
          </Text>
          <Text style={styles.meta}>{formatRange(event.startAt, event.endAt, tz)}</Text>
          {data?.group ? (
            <Text style={styles.meta}>
              One of {data.group.services.length} services: {data.group.services.map((s) => formatTime(s.startAt, tz)).join(", ")}
            </Text>
          ) : null}
          {approval ? (
            // The stamp, settled: who approved it and when (it lands with a bump only when you approve).
            <View style={styles.stamp} accessible accessibilityLabel={`Approved by ${approval.name} at ${approval.at}`}>
              <Text style={styles.stampWord}>APPROVED</Text>
              <Text style={styles.stampBy}>
                {approval.name} · {approval.at}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={() => router.push({ pathname: "/events/[id]", params: { id: event.id, team: event.team.name } })}
          style={({ pressed }) => [styles.open, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel={`Open ${event.name}`}
        >
          <Text style={styles.openText}>Open</Text>
        </Pressable>
      </View>
      <ScrollView {...dismissKeyboardOnSwipe} contentContainerStyle={styles.list}>
        {!data ? (
          loading ? (
            <ActivityIndicator color={colors.muted} style={{ marginTop: space.xl }} />
          ) : (
            <Text style={styles.muted}>{error?.message ?? "Couldn't load this program."}</Text>
          )
        ) : data.tasks.length === 0 ? (
          <Text style={styles.muted}>No items yet.</Text>
        ) : (
          <>
            {data.tasks.map((t, i) => {
              const mine = meId !== null && t.assigneeIds.includes(meId);
              const people = whoOf(data, t.assigneeIds, meId);
              return (
                <View key={t.id} style={styles.row}>
                  <Text style={styles.time}>{formatTime(t.startAt, tz)}</Text>
                  <View style={styles.rail}>
                    <View style={[styles.dot, mine && { backgroundColor: "#b98af5" }]} />
                    {i < data.tasks.length - 1 ? <View style={styles.line} /> : null}
                  </View>
                  <View style={styles.body}>
                    <Text style={[styles.title, mine && { color: "#b98af5" }]}>{t.title}</Text>
                    <Text style={styles.sub}>
                      {people.length ? <WhoText people={people} /> : null}
                      {people.length && t.durationMinutes ? " · " : null}
                      {t.durationMinutes ? formatDuration(t.durationMinutes) : null}
                    </Text>
                  </View>
                </View>
              );
            })}
            <GuestKey names={guestNames(data)} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  stamp: { alignSelf: "flex-start", marginTop: 6, paddingVertical: 4, paddingHorizontal: 10, borderWidth: 2, borderColor: "#b77cf2", borderRadius: 10, backgroundColor: "rgba(164,75,233,0.1)", transform: [{ rotate: "-4deg" }] },
  stampWord: { color: "#c99af5", fontSize: 14, letterSpacing: 1.5, ...font("800") },
  stampBy: { color: "#c99af5", fontSize: 11, ...font("600") },
  pane: { flex: 1, minWidth: 0 },
  head: { flexDirection: "row", alignItems: "flex-start", gap: space.lg, paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#1b1d24" },
  pillRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  countdown: { color: colors.accent, fontSize: 14, ...font("600") },
  name: { color: colors.text, fontSize: 26, letterSpacing: -0.4, ...font("800") },
  meta: { color: colors.muted, fontSize: 14, ...font("400") },
  open: { height: 44, paddingHorizontal: 22, borderRadius: 22, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  openText: { color: "#fff", fontSize: 15, ...font("700") },
  list: { paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: 60 },
  muted: { color: colors.muted, fontSize: 14, ...font("400") },
  row: { flexDirection: "row", gap: 12, minHeight: 60 },
  time: { width: 70, color: colors.muted, fontSize: 13, paddingTop: 2, ...font("700") },
  rail: { width: 12, alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, backgroundColor: "#3a3f4c" },
  line: { flex: 1, width: 2, backgroundColor: "#1f2330", marginTop: 4 },
  body: { flex: 1, paddingBottom: 16 },
  title: { color: colors.text, fontSize: 16, ...font("700") },
  sub: { color: colors.muted, fontSize: 13, marginTop: 3, ...font("400") },
});
