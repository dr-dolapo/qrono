import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Platform, Pressable, StyleSheet, Text, Vibration, View } from "react-native";
import { ApiError, api } from "../lib/api";
import { readCache, writeCache } from "../lib/cache";
import { useCachedApi } from "../lib/useCachedApi";
import { colors, font } from "../theme";
import { canPlan, unplanned, useRegularServices, whenText, type NextService, type Team } from "./regularServices";

/** How tall the purple strip is: also how far the page lifts to show it. */
export const STRIP = 66;
const PURPLE = "#5b2bd9";
const DISMISSED = "next-strip-dismissed";
// At most one tear per launch of the app, however often the Events tab comes back.
let toreThisLaunch = false;

/** "In 40 min", "In 17 hours" (soon: amber), "Tomorrow", "In 4 days". */
export function countdown(startAt: string, now = Date.now()): { text: string; soon: boolean } {
  const mins = Math.max(0, Math.round((Date.parse(startAt) - now) / 60_000));
  if (mins < 60) return { text: `In ${Math.max(mins, 1)} min`, soon: true };
  const hours = Math.round(mins / 60);
  if (hours < 24) return { text: `In ${hours} hour${hours === 1 ? "" : "s"}`, soon: true };
  const days = Math.round(hours / 24);
  return { text: days <= 1 ? "Tomorrow" : `In ${days} days`, soon: false };
}

function dismissedKeys(): string[] {
  return readCache<string[]>(DISMISSED)?.value ?? [];
}

/**
 * The nudge to draft the next regular service nobody has planned, for Admins and Planners, on
 * the Events tab. When it's due, the + vanishes, a line cracks across the screen just above the
 * tab bar, and the page lifts on a spring to show a purple strip underneath: a countdown, "Draft
 * Wednesday service now", a Draft button and ×. × drops the page back and brings the + back;
 * that date isn't offered again on this phone.
 *
 * Returns `lift` (how far the page's bottom edge has risen, for the tab layout), `fabAway` for
 * the +, and the strip and crack to draw behind and over the page.
 */
export function useNextProgramStrip({ onEvents, barHeight }: { onEvents: boolean; barHeight: number }) {
  const { data } = useCachedApi<{ teams: Team[] }>("/teams", "teams", () => 30 * 60_000);
  const teams = useMemo(() => (data?.teams ?? []).filter(canPlan), [data]);
  const { upcoming } = useRegularServices(teams);
  const [dismissed, setDismissed] = useState(dismissedKeys);
  const target = useMemo(() => unplanned(upcoming, 1).find((o) => !dismissed.includes(o.key)) ?? null, [upcoming, dismissed]);

  const lift = useRef(new Animated.Value(0)).current;
  const crack = useRef(new Animated.Value(0)).current;
  const crackFade = useRef(new Animated.Value(0)).current;
  const content = useRef(new Animated.Value(0)).current;
  const [open, setOpen] = useState(false);
  const [fabAway, setFabAway] = useState(false);
  const [shown, setShown] = useState<NextService | null>(null);
  const [planning, setPlanning] = useState(false);
  const busy = useRef(false);

  // Leaving Events folds it away at once; coming back shows it open again, without a new tear.
  useEffect(() => {
    if (!open) return;
    lift.setValue(onEvents ? STRIP : 0);
    content.setValue(onEvents ? 1 : 0);
    setFabAway(onEvents);
  }, [onEvents, open, lift, content]);

  // Due: tear it open, once per launch, a moment after the screen settles.
  useEffect(() => {
    if (!onEvents || !target || open || toreThisLaunch || busy.current) return;
    const t = setTimeout(() => void tear(target), 700);
    return () => clearTimeout(t);
  }, [onEvents, target, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Planned elsewhere in the meantime: fold it quietly.
  useEffect(() => {
    if (open && shown && !upcoming.some((u) => u.key === shown.key && !u.eventId)) void seal(false);
  }, [upcoming]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (a: Animated.CompositeAnimation) => new Promise<void>((done) => a.start(() => done()));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const tap = () => Platform.OS === "android" && Vibration.vibrate(8);

  async function tear(o: NextService) {
    busy.current = true;
    toreThisLaunch = true;
    setShown(o);
    const still = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
    setFabAway(true);
    if (still) {
      lift.setValue(STRIP);
      content.setValue(1);
    } else {
      await wait(290); // the + shrinks away first
      crackFade.setValue(1);
      await run(Animated.timing(crack, { toValue: 1, duration: 160, easing: Easing.bezier(0.3, 0.7, 0.4, 1), useNativeDriver: true }));
      tap();
      Animated.timing(crackFade, { toValue: 0, duration: 140, useNativeDriver: true }).start(() => crack.setValue(0));
      await run(Animated.timing(lift, { toValue: STRIP, duration: 480, easing: Easing.bezier(0.18, 1.35, 0.4, 1), useNativeDriver: false }));
      await run(Animated.timing(content, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    }
    setOpen(true);
    busy.current = false;
    AccessibilityInfo.announceForAccessibility?.(`${o.name} has no program yet. Draft it now?`);
  }

  async function seal(remember: boolean) {
    if (busy.current) return;
    busy.current = true;
    if (remember && shown) {
      const next = [...dismissedKeys().filter((k) => k !== shown.key), shown.key].slice(-30);
      writeCache(DISMISSED, next);
      setDismissed(next);
    }
    const still = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
    if (still) {
      content.setValue(0);
      lift.setValue(0);
    } else {
      await run(Animated.timing(content, { toValue: 0, duration: 130, easing: Easing.in(Easing.quad), useNativeDriver: true }));
      await run(Animated.timing(lift, { toValue: 0, duration: 240, easing: Easing.bezier(0.55, 0, 0.9, 0.4), useNativeDriver: false }));
      tap();
      await wait(120);
    }
    setOpen(false);
    setFabAway(false); // the + pops back
    busy.current = false;
  }

  async function draft() {
    if (!shown || busy.current) return;
    busy.current = true;
    setPlanning(true);
    try {
      let id = upcoming.find((u) => u.key === shown.key)?.eventId;
      if (!id) {
        const { event } = await api<{ event: { id: string } }>(`/teams/${encodeURIComponent(shown.team.id)}/events`, {
          body: { name: shown.name, startAt: shown.startAts[0], alsoAt: shown.startAts.slice(1), regularServiceId: shown.serviceId },
        });
        id = event.id;
      }
      router.push({ pathname: "/events/[id]", params: { id, team: shown.team.name } });
      // It's planned now: fold away behind the program as it opens.
      content.setValue(0);
      lift.setValue(0);
      setOpen(false);
      setFabAway(false);
    } catch (err) {
      AccessibilityInfo.announceForAccessibility?.(err instanceof ApiError ? err.message : "Couldn't create the program. Please try again.");
    } finally {
      setPlanning(false);
      busy.current = false;
    }
  }

  const visible = onEvents && (open || busy.current) && shown;
  const when = shown ? countdown(shown.startAts[0]!) : null;
  const strip = visible ? (
    <Animated.View
      style={[styles.strip, { bottom: barHeight, opacity: lift.interpolate({ inputRange: [0, 6], outputRange: [0, 1], extrapolate: "clamp" }) }]}
      pointerEvents={open ? "box-none" : "none"}
    >
      <Animated.View style={[styles.row, { opacity: content, transform: [{ scale: content.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] }]}>
        <View style={styles.words} accessible accessibilityLabel={`${shown!.name} has no program yet. ${when!.text}, ${whenText(shown!)}`}>
          <Text style={[styles.tag, when!.soon && styles.tagSoon]}>{when!.text}</Text>
          <Text style={styles.title} numberOfLines={1}>
            Draft {shown!.name} now
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {whenText(shown!)} · no program yet
          </Text>
        </View>
        <Pressable onPress={() => void draft()} disabled={planning} accessibilityRole="button" accessibilityLabel={`Draft ${shown!.name}`} style={({ pressed }) => [styles.draft, pressed && { opacity: 0.85 }]}>
          {planning ? <ActivityIndicator color={PURPLE} size="small" /> : <Text style={styles.draftText}>Draft</Text>}
        </Pressable>
        <Pressable onPress={() => void seal(true)} accessibilityRole="button" accessibilityLabel="Not now" hitSlop={6} style={({ pressed }) => [styles.close, pressed && { opacity: 0.7 }]}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </Animated.View>
      {/* The page and the tab bar cast faint shadows onto the purple, so it reads as underneath. */}
      <View style={styles.shadeTop} pointerEvents="none" />
      <View style={styles.shadeBottom} pointerEvents="none" />
    </Animated.View>
  ) : null;

  const crackLine = (
    <Animated.View
      pointerEvents="none"
      style={[styles.crack, { bottom: barHeight - 1, opacity: crackFade, transform: [{ scaleX: crack }] }]}
    />
  );

  return { lift, fabAway, strip, crackLine, open: !!visible };
}

const styles = StyleSheet.create({
  strip: { position: "absolute", left: 0, right: 0, height: STRIP, backgroundColor: PURPLE, overflow: "hidden" },
  row: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 18, paddingRight: 10 },
  words: { flex: 1, gap: 2 },
  tag: { alignSelf: "flex-start", fontSize: 11, lineHeight: 14, paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999, overflow: "hidden", color: "#ffffff", backgroundColor: "rgba(255,255,255,0.18)", ...font("600") },
  tagSoon: { color: "#3a2a00", backgroundColor: "#fbd56b" },
  title: { color: "#ffffff", fontSize: 15, lineHeight: 19, ...font("600") },
  sub: { color: "#d9ccff", fontSize: 12, lineHeight: 15, ...font("400") },
  draft: { height: 36, minWidth: 68, paddingHorizontal: 16, borderRadius: 18, backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center" },
  draftText: { color: PURPLE, fontSize: 14, ...font("700") },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" },
  closeText: { color: "#ffffff", fontSize: 22, lineHeight: 24, marginTop: -2, ...font("400") },
  shadeTop: { position: "absolute", left: 0, right: 0, top: 0, height: 8, experimental_backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0) 100%)" },
  shadeBottom: { position: "absolute", left: 0, right: 0, bottom: 0, height: 5, experimental_backgroundImage: "linear-gradient(0deg, rgba(0,0,0,0.14) 0%, rgba(0,0,0,0) 100%)" },
  crack: { position: "absolute", left: 0, right: 0, height: 1.5, backgroundColor: "#ffffff", transformOrigin: "left" },
});
void colors;
