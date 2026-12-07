import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { addDays, dayKey, dayOf, fromKey, todayKey } from "../calendar/dates";
import { colors, font, space } from "../theme";
import type { MyEvent } from "./types";

/** Pieces of the Luma-style Events timeline, shared by the phone and iPad layouts. */
export type Tab = "upcoming" | "past";

const FREE_DAY = require("../../assets/free-day.png");

/** The day heading on the timeline: "Dec 12" and "Saturday" (or Today, Tomorrow, Yesterday). */
export function timelineDay(key: string): { date: string; weekday: string } {
  const d = fromKey(key);
  const today = todayKey();
  const weekday =
    key === today ? "Today" : key === dayKey(addDays(fromKey(today), 1)) ? "Tomorrow" : key === dayKey(addDays(fromKey(today), -1)) ? "Yesterday" : d.toLocaleDateString("en-US", { weekday: "long" });
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return { date: d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }), weekday };
}

/** Upcoming and past events, grouped by day, soonest (or most recent) first. */
export function timelineSections(events: MyEvent[], tab: Tab) {
  const list = events.filter((e) => (tab === "past" ? e.status === "past" : e.status !== "past"));
  list.sort((a, b) => (tab === "past" ? b.startAt.localeCompare(a.startAt) : a.startAt.localeCompare(b.startAt)));
  const sections: { key: string; data: MyEvent[] }[] = [];
  for (const e of list) {
    const key = dayOf(e.startAt);
    const last = sections.at(-1);
    if (last?.key === key) last.data.push(e);
    else sections.push({ key, data: [e] });
  }
  return sections;
}

/** Upcoming / Past, side by side in a pill. */
export function TabSwitch({ tab, onChange }: { tab: Tab; onChange(t: Tab): void }) {
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {(["upcoming", "past"] as const).map((t) => (
        <Pressable
          key={t}
          onPress={() => onChange(t)}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === t }}
          style={[styles.switchItem, tab === t && styles.switchOn]}
          hitSlop={4}
        >
          <Text style={[styles.switchText, tab === t && styles.switchTextOn]}>{t === "upcoming" ? "Upcoming" : "Past"}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The dashed line down the left of the timeline. React Native only dashes whole borders, so a wider box is clipped to its left edge. */
export function DashedLine() {
  return (
    <View style={styles.dashClip} pointerEvents="none">
      <View style={styles.dash} />
    </View>
  );
}

/** An empty tab: a calendar with a tick, and what to do next. */
export function NothingHere({ tab, canCreate }: { tab: Tab; canCreate: boolean }) {
  return (
    <View style={styles.free}>
      <Image source={FREE_DAY} style={styles.freeImage} accessibilityIgnoresInvertColors accessible={false} />
      <Text style={styles.freeTitle} accessibilityRole="header">
        {tab === "past" ? "No past events yet" : "Nothing coming up"}
      </Text>
      <Text style={styles.freeBody}>
        {tab === "past"
          ? "Once an event has run, it's kept here with how long it actually took."
          : canCreate
            ? "Tap + to plan a program, then choose who runs each part."
            : "Programs you're part of will appear here."}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  free: { minHeight: 420, alignItems: "center", justifyContent: "center", gap: space.md, paddingHorizontal: space.xl, paddingBottom: space.xxl },
  freeImage: { width: 72, height: 72 },
  freeTitle: { color: colors.text, fontSize: 20, textAlign: "center", ...font("800") },
  freeBody: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: "center", ...font("400") },
  switch: { flexDirection: "row", padding: 3, borderRadius: 12, backgroundColor: "#1f2027", borderWidth: 1, borderColor: "#2a2c35" },
  switchItem: { height: 34, paddingHorizontal: 14, borderRadius: 9, justifyContent: "center" },
  switchOn: { backgroundColor: "#33343d" },
  switchText: { color: colors.muted, fontSize: 14, ...font("500") },
  switchTextOn: { color: "#fff", ...font("700") },
  dayRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6, marginBottom: 10 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#5d6170" },
  dayDate: { color: colors.text, fontSize: 15, ...font("700") },
  dayWeekday: { color: colors.muted, fontSize: 15, ...font("400") },
  // Each card carries its own piece of the dashed line, so it runs unbroken down the day.
  item: { paddingLeft: 20, paddingBottom: 12 },
  dashClip: { position: "absolute", left: 3, top: 0, bottom: 0, width: 1.5, overflow: "hidden" },
  dash: { position: "absolute", left: 0, top: -2, bottom: -2, width: 12, borderWidth: 1.5, borderColor: "#2c2f3a", borderStyle: "dashed" },
});

export const timelineStyles = styles;
