import { BlurView } from "expo-blur";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, BackHandler, Easing, Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ImageSourcePropType } from "react-native";
import { todayKey } from "../calendar/dates";
import { ApiError, api } from "../lib/api";
import { useCachedApi } from "../lib/useCachedApi";
import { colors, font } from "../theme";
import { canPlan, unplanned, useRegularServices, whenText, type NextService, type Team } from "./regularServices";

const PENCIL = require("../../assets/profile-icons/pencil.png") as ImageSourcePropType;
const AnimatedBlur = Animated.createAnimatedComponent(BlurView);

/**
 * The + on the Events tab, and what it opens: the page behind blurs, the + turns 45° into a
 * cancel button, and three pills rise above it within reach of a right thumb. The next service
 * nobody has planned is lowest (nearest the thumb), the one after it above, and "Different
 * program" on top. A team with no regular services goes straight to the New program screen.
 *
 * `bottom` is how far the + sits from the foot of the screen; `blurTarget` is the page to blur.
 */
/** `away`: the + shrinks out of the way (the next-program strip is showing) and pops back after. */
export function NewProgramMenu({ bottom, blurTarget, away = false }: { bottom: number; blurTarget: RefObject<ComponentRef<typeof View> | null>; away?: boolean }) {
  const { width } = useWindowDimensions();
  const { data } = useCachedApi<{ teams: Team[] }>("/teams", "teams", () => 30 * 60_000);
  const teams = useMemo(() => (data?.teams ?? []).filter(canPlan), [data]);
  const { upcoming, loading, refresh } = useRegularServices(teams);

  const [open, setOpen] = useState(false);
  // Stays drawn while it animates away.
  const [shown, setShown] = useState(false);
  // Fixed once they're on screen, so a refresh never swaps a pill under someone's thumb.
  const [options, setOptions] = useState<NextService[] | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [still, setStill] = useState(false);
  const [solid, setSolid] = useState(false);
  const busy = useRef(false);
  const gone = useRef(new Animated.Value(away ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(gone, {
      toValue: away ? 1 : 0,
      duration: away ? 200 : 260,
      // Going: a little swell, then gone. Coming back: a pop past full size.
      easing: away ? Easing.bezier(0.5, 0, 0.75, 0) : Easing.bezier(0.3, 1.6, 0.5, 1),
      useNativeDriver: true,
    }).start();
  }, [away, gone]);
  const motion = useRef(new Animated.Value(0)).current;
  // Blur strength can't run on the native driver, so it has a value of its own.
  const glass = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setSolid);
    const subs = [
      AccessibilityInfo.addEventListener("reduceMotionChanged", setStill),
      AccessibilityInfo.addEventListener("reduceTransparencyChanged", setSolid),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  const animate = (to: 0 | 1) => {
    const duration = still ? 0 : to ? 340 : 200;
    Animated.timing(glass, { toValue: to, duration, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    Animated.timing(motion, { toValue: to, duration, easing: Easing.linear, useNativeDriver: true }).start(({ finished }) => {
      if (finished && to === 0) setShown(false);
    });
  };

  const goToForm = () => router.push({ pathname: "/events/new", params: { day: todayKey() } });

  function show() {
    const next = unplanned(upcoming, 2);
    if (!next.length && !loading) return goToForm();
    setOptions(next.length ? next : null);
    setError(null);
    setShown(true);
    setOpen(true);
    animate(1);
    void refresh();
  }
  function close() {
    if (busy.current) return;
    setOpen(false);
    animate(0);
  }

  // Opened before the services had loaded: fill the waiting pills in when they arrive.
  useEffect(() => {
    if (open && options === null && !loading) setOptions(unplanned(upcoming, 2));
  }, [open, options, loading, upcoming]);

  // Android's back button closes the menu, not the app.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => sub.remove();
  });

  async function plan(o: NextService) {
    if (busy.current) return;
    busy.current = true;
    setPlanning(o.key);
    setError(null);
    try {
      // Someone may have planned it since the menu opened: open theirs, don't make a second.
      let id = upcoming.find((u) => u.key === o.key)?.eventId;
      if (!id) {
        const { event } = await api<{ event: { id: string } }>(`/teams/${encodeURIComponent(o.team.id)}/events`, {
          body: { name: o.name, startAt: o.startAts[0], alsoAt: o.startAts.slice(1), regularServiceId: o.serviceId },
        });
        id = event.id;
      }
      busy.current = false;
      close();
      router.push({ pathname: "/events/[id]", params: { id, team: o.team.name } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the program. Please try again.");
    } finally {
      busy.current = false;
      setPlanning(null);
    }
  }

  if (!teams.length) return null;

  // Bottom to top: soonest first, so it's nearest the thumb.
  const services: (NextService | null)[] = options ?? [null, null];
  const rows = services.length + 1;
  /** A pill's rise, `fromBottom` places up: the lowest starts first. */
  const rise = (fromBottom: number) => {
    const start = (0.4 * fromBottom) / Math.max(rows - 1, 1);
    return {
      opacity: motion.interpolate(eased(start, start + 0.6, 0, 1, Easing.out(Easing.quad))),
      transform: [{ translateY: motion.interpolate(eased(start, start + 0.6, 90, 0, Easing.bezier(0.2, 1.1, 0.35, 1))) }],
    };
  };
  const spin = eased(0, 1, 0, 45, Easing.bezier(0.3, 1.5, 0.5, 1));
  const turn = motion.interpolate({ ...spin, outputRange: spin.outputRange.map((d) => `${d.toFixed(3)}deg`) });
  const waiting = planning !== null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" accessibilityViewIsModal={open} onAccessibilityEscape={close}>
      {shown ? (
        <>
          {solid ? null : (
            <AnimatedBlur
              intensity={glass.interpolate({ inputRange: [0, 1], outputRange: [1, 40] })}
              tint="dark"
              blurMethod="dimezisBlurViewSdk31Plus"
              blurTarget={blurTarget}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          {/* Also what dims the page on Android phones too old to blur. */}
          <Animated.View style={[StyleSheet.absoluteFill, solid ? styles.solid : styles.dim, { opacity: motion }]} pointerEvents="none" />
          {/* Tapping anywhere off the pills closes it. The cancel button does this for screen readers. */}
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} importantForAccessibility="no" />

          <View style={[styles.stack, { bottom: bottom + BUTTON + 16, left: Math.max(EDGE, width - EDGE - 420) }]} pointerEvents={open ? "box-none" : "none"}>
            {error ? (
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
            <Animated.View style={rise(rows - 1)}>
              <Pressable
                onPress={() => {
                  close();
                  goToForm();
                }}
                disabled={waiting}
                accessibilityRole="button"
                accessibilityLabel="Different program. Pick a name and date"
                style={({ pressed }) => [styles.pill, waiting && styles.off, pressed && styles.pressed]}
              >
                <View style={[styles.disc, styles.discLight]}>
                  <Image source={PENCIL} style={styles.pencil} accessible={false} />
                </View>
                <View style={styles.words}>
                  <Text style={styles.name} numberOfLines={1}>
                    Different program
                  </Text>
                  <Text style={styles.when} numberOfLines={1}>
                    Pick a name and date
                  </Text>
                </View>
              </Pressable>
            </Animated.View>
            {services
              .map((o, i) => (
                <Animated.View key={o?.key ?? `waiting-${i}`} style={rise(i)}>
                  {o ? (
                    <ServicePill service={o} next={i === 0} showTeam={teams.length > 1} busy={planning === o.key} disabled={waiting} onPress={() => void plan(o)} />
                  ) : (
                    <View style={[styles.pill, styles.waiting]} accessible accessibilityLabel="Loading your next service">
                      <View style={[styles.disc, styles.discLight]}>
                        <ActivityIndicator color={PURPLE} size="small" />
                      </View>
                    </View>
                  )}
                </Animated.View>
              ))
              .reverse()}
          </View>
        </>
      ) : null}

      <Animated.View
        style={[styles.addWrap, { bottom, opacity: gone.interpolate({ inputRange: [0, 0.9, 1], outputRange: [1, 1, 0] }), transform: [{ scale: gone.interpolate({ inputRange: [0, 0.35, 1], outputRange: [1, 1.18, 0] }) }] }]}
        pointerEvents={away ? "none" : "box-none"}
      >
      <Pressable
        onPress={open ? close : show}
        disabled={waiting}
        style={({ pressed }) => [styles.add, pressed && { opacity: 0.85, transform: [{ scale: 0.96 }] }]}
        accessibilityRole="button"
        accessibilityLabel={open ? "Cancel" : "New program"}
        accessibilityState={{ expanded: open }}
        hitSlop={open ? 0 : 8}
      >
        <Animated.View style={[styles.plus, { transform: [{ rotate: turn }] }]}>
          <View style={[styles.bar, styles.across]} />
          <View style={[styles.bar, styles.down]} />
        </Animated.View>
      </Pressable>
      </Animated.View>
    </View>
  );
}

/** A coming service: its date in a circle, its name and time, and "Next" on the soonest. */
function ServicePill({ service, next, showTeam, busy, disabled, onPress }: { service: NextService; next: boolean; showTeam: boolean; busy: boolean; disabled: boolean; onPress(): void }) {
  const month = new Date(`${service.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const day = String(Number(service.date.slice(8)));
  const when = showTeam ? `${whenText(service)} · ${service.team.name}` : whenText(service);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${next ? "Next: " : ""}${service.name}, ${day} ${month}, ${when}`}
      accessibilityHint="Creates the program"
      accessibilityState={{ busy, disabled }}
      style={({ pressed }) => [styles.pill, disabled && !busy && styles.off, pressed && styles.pressed]}
    >
      <View style={styles.disc}>
        {busy ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <>
            <Text style={styles.day} allowFontScaling={false}>
              {day}
            </Text>
            <Text style={styles.month} allowFontScaling={false}>
              {month}
            </Text>
          </>
        )}
      </View>
      <View style={styles.words}>
        <Text style={styles.name} numberOfLines={1}>
          {service.name}
        </Text>
        <Text style={styles.when} numberOfLines={1}>
          {busy ? "Creating program…" : when}
        </Text>
      </View>
      {next && !busy ? (
        <View style={styles.tag}>
          <Text style={styles.tagText} maxFontSizeMultiplier={1.3}>
            Next
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * An interpolation that follows `ease` between `start` and `end`. The native driver can't take an
 * easing on an interpolation, so the curve is drawn as short straight steps.
 */
function eased(start: number, end: number, from: number, to: number, ease: (t: number) => number) {
  const steps = Array.from({ length: 13 }, (_, i) => i / 12);
  return {
    inputRange: steps.map((t) => start + (end - start) * t),
    outputRange: steps.map((t) => from + (to - from) * ease(t)),
    extrapolate: "clamp" as const,
  };
}

const PURPLE = "#9850e0";
const EDGE = 20;
const BUTTON = 54;

const styles = StyleSheet.create({
  dim: { backgroundColor: "rgba(20,10,36,0.4)" },
  solid: { backgroundColor: "rgba(12,7,20,0.96)" },
  stack: { position: "absolute", right: EDGE, gap: 10 },
  // All three the same size, whatever they say.
  pill: { minHeight: 64, borderRadius: 32, flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 7, paddingLeft: 7, paddingRight: 20, backgroundColor: "#e3cdfa" },
  pressed: { transform: [{ scale: 0.97 }] },
  off: { opacity: 0.55 },
  waiting: { opacity: 0.7 },
  disc: { width: 50, height: 50, borderRadius: 25, backgroundColor: PURPLE, alignItems: "center", justifyContent: "center" },
  discLight: { backgroundColor: "#ffffff" },
  day: { color: "#fff", fontSize: 18, lineHeight: 20, ...font("700") },
  month: { color: "#fff", fontSize: 11, lineHeight: 13, ...font("600") },
  pencil: { width: 20, height: 20, tintColor: "#5a2496" },
  words: { flex: 1, gap: 2 },
  name: { color: "#25103f", fontSize: 16, lineHeight: 20, ...font("600") },
  when: { color: "#4f3370", fontSize: 13, lineHeight: 17, ...font("500") },
  tag: { backgroundColor: PURPLE, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 4 },
  tagText: { color: "#fff", fontSize: 12, lineHeight: 16, ...font("600") },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20, textAlign: "center", paddingHorizontal: 12, ...font("500") },
  // Bottom right, where a right thumb rests.
  addWrap: { position: "absolute", right: EDGE },
  add: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  // Drawn, not typed, so it turns exactly about its centre.
  plus: { width: 20, height: 20 },
  bar: { position: "absolute", backgroundColor: "#fff", borderRadius: 1.25 },
  across: { left: 1, right: 1, top: 8.75, height: 2.5 },
  down: { top: 1, bottom: 1, left: 8.75, width: 2.5 },
});
