import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { ApiError, api } from "../../lib/api";
import { SwipeRow } from "../../components/SwipeRow";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/Button";
import { TimelineCard, startsIn } from "../../events/TimelineCard";
import { DashedLine, NothingHere, TabSwitch, timelineDay, timelineSections, timelineStyles as tl, type Tab } from "../../events/Timeline";
import type { MyEvent } from "../../events/types";
import { VerifyEmailBanner } from "../../events/VerifyEmailBanner";
import { OfflineBanner } from "../../components/OfflineBanner";
import { saveUpcoming } from "../../lib/prefetch";
import { useCachedApi } from "../../lib/useCachedApi";
import { useNow } from "../../lib/useNow";
import { canPlan, type Team } from "../../program/regularServices";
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
  // Admins and Planners can start a program with the + (program/NewProgramMenu, drawn by the tabs layout).
  const { data: teams } = useCachedApi<{ teams: Team[] }>("/teams", "teams", () => 30 * 60_000);
  const canCreate = (teams?.teams ?? []).some(canPlan);
  const plannerOf = useMemo(() => new Set((teams?.teams ?? []).filter(canPlan).map((t) => t.id)), [teams]);
  async function deleteDraft(e: MyEvent) {
    try {
      await api(`/events/${e.id}`, { method: "DELETE" });
      await refresh();
    } catch (err) {
      Alert.alert("Couldn't delete it", err instanceof ApiError ? err.message : "Check your connection and try again.");
    }
  }
  const now = useNow(30_000);
  const [tab, setTab] = useState<Tab>("upcoming");

  const events = data?.events ?? [];
  const sections = useMemo(() => timelineSections(events, tab), [events, tab]);
  const next = useMemo(() => (tab === "upcoming" ? sections.flatMap((s) => s.data).find((e) => e.status !== "live") : undefined), [sections, tab]);

  const unverified = user && !user.emailVerified;
  const blockedByEmail = error?.code === "email_unverified";

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <OfflineBanner savedAt={savedAt} />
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
            {item.status === "draft" && plannerOf.has(item.team.id) ? (
              // Drafts: swipe left to delete (press and hold, like the web).
              <SwipeRow actions={[{ label: "Delete", tone: "danger", onPress: () => deleteDraft(item) }]}>
                <TimelineCard event={item} countdown={item.id === next?.id ? startsIn(item.startAt, now) : null} />
              </SwipeRow>
            ) : (
              <TimelineCard event={item} countdown={item.id === next?.id ? startsIn(item.startAt, now) : null} />
            )}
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingTop: space.sm, paddingBottom: space.md },
  title: { color: colors.text, fontSize: 30, ...font("800") },
  // Room at the bottom so the last card can scroll clear of the + button.
  content: { paddingHorizontal: 18, paddingTop: space.sm, paddingBottom: 96, flexGrow: 1 },
  empty: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  emptyTitle: { color: colors.text, fontSize: 16, ...font("600") },
  emptyBody: { color: colors.muted, fontSize: 14, ...font("400"), lineHeight: 20 },
});
