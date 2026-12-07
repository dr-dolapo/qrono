import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthProvider";
import { todayKey } from "../../calendar/dates";
import { Button } from "../../components/Button";
import { EventPreview } from "../../events/EventPreview";
import { TimelineCard, startsIn } from "../../events/TimelineCard";
import { useLayout } from "../../lib/layout";
import { DashedLine, NothingHere, TabSwitch, timelineDay, timelineSections, timelineStyles as tl, type Tab } from "../../events/Timeline";
import type { MyEvent } from "../../events/types";
import { VerifyEmailBanner } from "../../events/VerifyEmailBanner";
import { OfflineBanner } from "../../components/OfflineBanner";
import { saveUpcoming } from "../../lib/prefetch";
import { useCachedApi } from "../../lib/useCachedApi";
import { useNow } from "../../lib/useNow";
import { colors, font, radius, space } from "../../theme";
import { dismissKeyboardOnSwipe } from "../../lib/keyboard";

/**
 * Events, Luma-style: Upcoming and Past tabs, each a timeline of days with that day's
 * programs. Opens on Upcoming.
 */
export default function Events() {
  const { user } = useAuth();
  // The saved list first, then a check for changes (every 5 minutes while it's open).
  const { data, error, loading, refreshing, refresh, savedAt } = useCachedApi<{ events: MyEvent[] }>("/me/events", "events", () => 5 * 60_000);
  // Each time the list is fresh, save the next 14 days of events so they open instantly, even offline.
  useEffect(() => {
    if (data) void saveUpcoming(data.events);
  }, [data, savedAt]);
  // Admins and Planners can start a program from here.
  const { data: teams } = useCachedApi<{ teams: { role: string; status: string }[] }>("/teams", "teams", () => 30 * 60_000);
  const canCreate = (teams?.teams ?? []).some((t) => t.status === "active" && (t.role === "approver" || t.role === "admin"));
  const now = useNow(30_000);
  const [tab, setTab] = useState<Tab>("upcoming");

  const events = data?.events ?? [];
  const sections = useMemo(() => timelineSections(events, tab), [events, tab]);
  const next = useMemo(() => (tab === "upcoming" ? sections.flatMap((s) => s.data).find((e) => e.status !== "live") : undefined), [sections, tab]);

  // iPad: the timeline sits beside (landscape) or above (portrait) a preview of the chosen event.
  const layout = useLayout();
  const [focus, setFocus] = useState<string | null>(null);
  const shown = useMemo(() => sections.flatMap((s) => s.data), [sections]);
  const focused = layout.wide ? (shown.find((e) => e.id === focus) ?? shown[0] ?? null) : null;

  const unverified = user && !user.emailVerified;
  const blockedByEmail = error?.code === "email_unverified";

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <OfflineBanner savedAt={savedAt} />
      <View style={layout.wide ? (layout.landscape ? styles.wideRow : styles.wideColumn) : styles.fill}>
      <View style={layout.wide ? (layout.landscape ? styles.listSide : styles.listTop) : styles.fill}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Events
        </Text>
        <TabSwitch tab={tab} onChange={setTab} />
      </View>

      <SectionList {...dismissKeyboardOnSwipe}
        key={tab}
        sections={sections}
        keyExtractor={(e) => e.id}
        renderSectionHeader={({ section }) => {
          const h = timelineDay(section.key);
          return (
            <View style={tl.dayRow} accessible accessibilityRole="header">
              <View style={tl.dot} />
              <Text style={tl.dayDate}>{h.date}</Text>
              <Text style={tl.dayWeekday}>{h.weekday}</Text>
            </View>
          );
        }}
        renderItem={({ item }) => (
          <View style={tl.item}>
            <DashedLine />
            <TimelineCard
              event={item}
              countdown={item.id === next?.id ? startsIn(item.startAt, now) : null}
              selected={!!focused && focused.id === item.id}
              onPress={layout.wide ? () => setFocus(item.id) : undefined}
            />
          </View>
        )}
        SectionSeparatorComponent={() => <View style={{ height: 4 }} />}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}
        ListHeaderComponent={unverified || blockedByEmail ? <VerifyEmailBanner email={user?.email ?? "your email"} onConfirmed={refresh} /> : undefined}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.muted} style={{ marginTop: space.xxl }} />
          ) : error && !blockedByEmail ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>Couldn't load your events</Text>
              <Text style={styles.emptyBody}>{error.message}</Text>
              <Button label="Try again" variant="secondary" onPress={refresh} />
            </View>
          ) : (
            <NothingHere tab={tab} canCreate={canCreate} />
          )
        }
      />

      {/* New program: bottom right, where a right thumb rests. */}
      {canCreate && !layout.wide ? (
        <Pressable
          onPress={() => router.push({ pathname: "/events/new", params: { day: todayKey() } })}
          style={({ pressed }) => [styles.add, pressed && { opacity: 0.85, transform: [{ scale: 0.96 }] }]}
          accessibilityRole="button"
          accessibilityLabel="New program"
          hitSlop={8}
        >
          <Text style={styles.addText}>+</Text>
        </Pressable>
      ) : null}
      </View>
      {layout.wide ? (
        <View style={layout.landscape ? styles.previewSide : styles.previewBelow}>
          {focused ? (
            <EventPreview key={focused.id} event={focused} now={now} />
          ) : (
            <View style={styles.noPreview}>
              <Text style={styles.noPreviewText}>{tab === "past" ? "Past programs will show here." : "Choose a program to see it here."}</Text>
            </View>
          )}
        </View>
      ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  fill: { flex: 1 },
  // iPad: timeline and preview.
  wideRow: { flex: 1, flexDirection: "row" },
  wideColumn: { flex: 1 },
  listSide: { width: 470, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: "#1b1d24" },
  listTop: { height: "46%", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#1b1d24" },
  previewSide: { flex: 1, paddingTop: space.lg },
  previewBelow: { flex: 1, paddingTop: space.lg },
  noPreview: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  noPreviewText: { color: colors.muted, fontSize: 15, ...font("500") },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingTop: space.sm, paddingBottom: space.md },
  title: { color: colors.text, fontSize: 30, ...font("800") },
  // 50% bigger than the old header button (36 → 54), floating just above the tab bar.
  add: {
    position: "absolute",
    right: 20,
    bottom: 20,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  addText: { color: "#fff", fontSize: 34, lineHeight: 38, marginTop: -3, ...font("400") },
  // Room at the bottom so the last card can scroll clear of the + button.
  content: { paddingHorizontal: 18, paddingTop: space.sm, paddingBottom: 96, flexGrow: 1 },
  empty: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  emptyTitle: { color: colors.text, fontSize: 16, ...font("600") },
  emptyBody: { color: colors.muted, fontSize: 14, ...font("400"), lineHeight: 20 },
});
