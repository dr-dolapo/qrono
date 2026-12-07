import { Stack, router } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Alert, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, type ScrollViewInstance, Text, Vibration, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatTab, Composer } from "../chat/ChatTab";
import { useChat } from "../chat/useChat";
import { Button } from "../components/Button";
import { ChatIcon } from "../components/TabIcons";
import { TextField } from "../components/TextField";
import { OfflineBanner } from "../components/OfflineBanner";
import { ApiError } from "../lib/api";
import { readCache, writeCache } from "../lib/cache";
import { useOnline } from "../lib/connectivity";
import { sendOrQueue } from "../lib/outbox";
import { formatDuration, formatTime } from "../lib/time";
import { useNow } from "../lib/useNow";
import { useKeyboardHeight, dismissKeyboardOnSwipe } from "../lib/keyboard";
import { useLayout } from "../lib/layout";
import { DelaySheet } from "./DelaySheet";
import { SlideControl, UndoToast, runLive, sliderStep } from "./LiveControls";
import { useLiveEvent } from "../live/useLiveEvent";
import { colors, font } from "../theme";
import { ConfettiBurst, Horn, HORN, ROUND_MS, ROUNDS } from "./Celebration";
import { allFace, expectedStarts, faceProgress, followPlan, formatFace, meFace, PART_DONE, type Face, type FaceTask, type Tone } from "./faces";
import type { EventDetail } from "./types";
import { GuestKey, WhoText, guestNames, whoOf } from "../components/Who";

type Tab = "me" | "all" | "messages";

/** The pushdown's colours. Amber is light, so its text is dark. */
const TONES: Record<Tone, { bg: string; fg: string; sub: string; button: string }> = {
  purple: { bg: "#460976", fg: "#ffffff", sub: "rgba(255,255,255,0.78)", button: "rgba(255,255,255,0.14)" },
  amber: { bg: "#f5b301", fg: "#1c1300", sub: "rgba(28,19,0,0.78)", button: "rgba(0,0,0,0.12)" },
  green: { bg: "#15803d", fg: "#ffffff", sub: "rgba(255,255,255,0.85)", button: "rgba(255,255,255,0.16)" },
  red: { bg: "#c62828", fg: "#ffffff", sub: "rgba(255,255,255,0.85)", button: "rgba(255,255,255,0.16)" },
};
const PILL = "#460a76";
const PILL_ON = "#23093b";
const MINE = "#b98af5";

/**
 * The event screen once it's approved or live. The coloured pushdown at the top holds one big
 * countdown; Me (your part), All (the program as it runs) and Messages sit below it. Everything
 * else (title, venue, times) is left out: in the moment, it's noise.
 */
export function PushdownScreen({
  data,
  onUpdated,
  refresh,
  savedAt,
}: {
  data: EventDetail;
  onUpdated(d: EventDetail): void;
  refresh(): void;
  /** When the saved copy was last confirmed fresh, for the offline banner. */
  savedAt: number | null;
}) {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  // iPad: landscape puts the countdown on the left and the program on the right; a wide portrait
  // window keeps the countdown on top with the program and the team chat side by side below it.
  const layout = useLayout();
  const sideBySide = layout.landscape;
  const chatBeside = layout.wide && !layout.landscape;
  const eventId = data.event.id;
  const chat = useChat(eventId);
  const { state: liveState, clockOffset, connection } = useLiveEvent(eventId, (msg) => {
    if (msg.type === "plan-changed") refresh();
    if (msg.type === "broadcast") chat.incoming();
    if (msg.type === "broadcasts-changed") void chat.reload();
  });
  // The live room's last state is saved, so reopening mid-event with no connection still knows what was on.
  const liveKey = `live:${eventId}`;
  const [savedLive] = useState(() => readCache<NonNullable<typeof liveState>>(liveKey)?.value ?? null);
  useEffect(() => {
    if (liveState) writeCache(liveKey, liveState);
  }, [liveState, liveKey]);
  const state = liveState ?? savedLive;
  const online = useOnline();
  const now = useNow(1000) + clockOffset;

  const participant = data.me.participant;
  const declined = participant?.response === "declined";
  const mine = useMemo(
    () => new Set(participant && !declined ? data.tasks.filter((t) => t.assigneeIds.includes(participant.id)).map((t) => t.id) : []),
    [data, participant, declined],
  );

  // The live room's view of each item (status, when it actually started) over the plan.
  const live = new Map((state?.tasks ?? []).map((t) => [t.id, t]));
  const tasks: FaceTask[] = data.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    // Approved and live programs always have lengths.
    durationMinutes: t.durationMinutes ?? 0,
    plannedStartAt: t.startAt,
    status: live.get(t.id)?.status ?? t.status,
    actualStartAt: live.get(t.id)?.actualStartAt ?? null,
  }));
  // How long finished items actually ran (started early after 4 of 10 minutes → 4 min).
  const ran = new Map<string, number>();
  for (const t of state?.tasks ?? []) {
    if (t.status === "done" && t.actualStartAt && t.actualEndAt) ran.set(t.id, Math.max(1, Math.round((Date.parse(t.actualEndAt) - Date.parse(t.actualStartAt)) / 60_000)));
  }
  const status = state?.event.status ?? data.event.status;
  const heard = {
    status,
    startAt: data.event.startAt,
    tasks,
    currentTaskId: state?.currentTaskId ?? null,
    mine,
    warningMs: (data.team?.liveWarningMinutes ?? 1) * 60_000,
    now,
  };
  // Not connected to the live room: follow the plan from the last thing we heard. Snaps back to
  // the real state as soon as the connection returns.
  const input = connection === "connected" ? heard : followPlan(heard);
  const following = !online && input.status === "live";
  const me = meFace(input);
  // Each item's start as things stand (moves when items start early or run late).
  const starts = expectedStarts(input);
  const all = allFace(input);

  const [tab, setTab] = useState<Tab>(me ? "me" : "all");
  useEffect(() => {
    if (!me && tab === "me") setTab("all");
  }, [me, tab]);
  const face = tab === "me" ? me ?? all : tab === "all" ? all : me ?? all;

  // A light tap when the colour changes: the cue to get ready, or that time is up.
  const lastTone = useRef(face.tone);
  useEffect(() => {
    if (lastTone.current !== face.tone) Vibration.vibrate(60);
    lastTone.current = face.tone;
  }, [face.tone]);

  // Unread: messages from others newer than when the chat was last open.
  const unread = chat.unread;
  const open = (t: Tab) => {
    setTab(t);
    if (t === "messages") chat.markSeen();
  };
  // With the chat beside the program (iPad portrait), Messages isn't a tab of its own.
  useEffect(() => {
    if (chatBeside && tab === "messages") setTab(me ? "me" : "all");
  }, [chatBeside, tab, me]);
  const chatShown = tab === "messages" || chatBeside;
  // While the chat is showing, new messages count as seen, and it scrolls to the newest.
  const scroller = useRef<ScrollViewInstance>(null);
  const chatScroller = useRef<ScrollViewInstance>(null);
  const count = chat.chat.messages.length;
  const { markSeen } = chat;
  useEffect(() => {
    if (!chatShown) return;
    markSeen();
    const t = setTimeout(() => (chatBeside ? chatScroller : scroller).current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [chatShown, chatBeside, count, markSeen]);
  const keyboard = useKeyboardHeight();
  const latest = [...chat.chat.messages].reverse().find((m) => !m.mine && !m.removed);
  // On Messages the pushdown draws up to just the caption and the time left, so the chat has
  // room; going back to Me or All it opens out again. The text grows and shrinks with it.
  // On an iPad there's room for everything, so it never draws up.
  const folded = tab === "messages" && !layout.wide;
  const expand = useRef(new Animated.Value(folded ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(expand, { toValue: folded ? 0 : 1, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [folded, expand]);

  // Offline, the change shows straight away and is sent when the connection is back.
  async function respond(response: "acknowledged" | "declined", reason: string | null) {
    const sent = await sendOrQueue<EventDetail>(
      `/events/${encodeURIComponent(eventId)}/response`,
      response === "declined" ? { response, reason } : { response },
      response === "declined" ? "that you can't make it" : "that you can make it",
    );
    onUpdated(sent ?? { ...data, me: { ...data.me, participant: participant && { ...participant, response, declineReason: reason } } });
  }

  const [menu, setMenu] = useState(false);
  const [declining, setDeclining] = useState(false);
  const tone = TONES[face.tone];

  // Your part is done: the confetti horn, three rounds of 7 seconds, then it stops for this visit.
  const celebrate = tab === "me" && !!me && me.caption === PART_DONE;
  const [round, setRound] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
  }, []);
  useEffect(() => {
    if (!celebrate || reduceMotion || round >= ROUNDS) return;
    const t = setTimeout(() => setRound((r) => r + 1), ROUND_MS);
    return () => clearTimeout(t);
  }, [celebrate, reduceMotion, round]);
  const playing = celebrate && !reduceMotion && round < ROUNDS;
  const [top, setTop] = useState<{ y: number; width: number; height: number } | null>(null);
  const screen = useWindowDimensions();
  // The horn's mouth at rest: it pivots on its tip, HORN.bottom + 2px above the bottom of the pushdown.
  const mouth = top && {
    x: top.width * HORN.across + HORN.mouthAtRest.dx,
    y: top.y + top.height - HORN.bottom - (HORN.height - HORN.tip) + HORN.mouthAtRest.dy,
  };
  const tz = data.event.timezone;

  // Admins and Planners run the event from here: slide to start, skip to the next item, or end.
  const canRun = !!data.permissions.canRunLive;
  const run = useMemo(() => runLive(eventId), [eventId]);
  const step = canRun ? sliderStep({ status: input.status, startAt: data.event.startAt, now, tasks: input.tasks, currentTaskId: input.currentTaskId }) : null;
  const [undoFor, setUndoFor] = useState<string | null>(null);
  // Before it starts, Admins and Planners can delay the start (the whole program moves).
  const canDelay = canRun && input.status === "approved";
  // Delayed and not started yet: a badge, and the planned times struck through under the new ones.
  const delayMs = input.status === "approved" && data.event.delayedFrom ? Date.parse(data.event.startAt) - Date.parse(data.event.delayedFrom) : 0;
  const delayMinutes = Math.round(delayMs / 60_000);
  const [delaying, setDelaying] = useState(false);
  const clearUndo = useCallback(() => setUndoFor(null), []);
  function endFromMenu() {
    setMenu(false);
    Alert.alert("End the event?", "Anything not done yet is marked skipped, and guest links stop working. This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "End event",
        style: "destructive",
        onPress: () => void run("end").catch((err) => Alert.alert("Couldn't end the event", err instanceof ApiError ? err.message : "Check your connection and try again.")),
      },
    ]);
  }

  return (
    <View style={[styles.screen, { backgroundColor: tone.bg }, sideBySide && styles.screenRow]}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style={face.tone === "amber" ? "dark" : "light"} />

      <View style={sideBySide ? [styles.pane, { width: Math.min(600, layout.width * 0.48) }] : undefined}>
      <View style={{ paddingTop: insets.top }}>
        {/* Offline: a slim strip in a darker shade of the pushdown, so the colour still runs to the top. */}
        <OfflineBanner savedAt={savedAt} following={following} tint="rgba(0,0,0,0.25)" color={tone.fg} />
      </View>
      <Animated.View
        style={[
          styles.top,
          { paddingTop: 8, paddingBottom: expand.interpolate({ inputRange: [0, 1], outputRange: [40, 48] }) },
          layout.wide && styles.topWide,
          sideBySide && styles.topSide,
          celebrate && { paddingBottom: 100 },
        ]}
        onLayout={(e) => setTop({ y: e.nativeEvent.layout.y, width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        <View style={styles.topRow}>
          <RoundButton label="Back to events" color={tone.button} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
            <Text style={[styles.glyph, { color: tone.fg }]}>‹</Text>
          </RoundButton>
          {participant || (canRun && input.status === "live") ? (
            <RoundButton label="More" color={tone.button} onPress={() => setMenu(true)}>
              <View style={styles.kebab}>
                {[0, 1, 2].map((i) => (
                  <View key={i} style={[styles.kebabDot, { backgroundColor: tone.fg }]} />
                ))}
              </View>
            </RoundButton>
          ) : null}
        </View>
        {delayMinutes > 0 ? (
          <Fold open={expand} height={BADGE_FOLD}>
            <Text style={[styles.delayed, { color: tone.fg, marginTop: 14 }]} accessibilityLabel={`Start delayed ${delayMinutes} minutes`}>
              DELAYED {delayMinutes} MIN
            </Text>
          </Fold>
        ) : null}
        <View style={sideBySide ? styles.centre : undefined}>
        <Countdown face={face} now={now} fg={tone.fg} sub={tone.sub} expand={expand} zoom={sideBySide ? 1.6 : layout.wide ? 1.4 : 1} />
        {step || canDelay ? (
          <Fold open={expand} height={CONTROLS_FOLD}>
          <View style={[styles.controls, { marginTop: 14 }]}>
            {step ? (
              <View style={{ flex: 1 }}>
                <SlideControl step={step} online={online} fg={tone.fg} bg={tone.bg} track={tone.button} run={run} onSkipped={setUndoFor} />
              </View>
            ) : null}
            {canDelay ? (
              <Pressable
                onPress={() => setDelaying(true)}
                disabled={!online}
                accessibilityRole="button"
                accessibilityLabel="Delay the start"
                style={({ pressed }) => [styles.delay, { backgroundColor: tone.button }, !step && { flex: 1 }, !online && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
              >
                <Text style={[styles.delayText, { color: tone.fg }]}>{step ? "Delay" : "Delay the start"}</Text>
              </Pressable>
            ) : null}
          </View>
          </Fold>
        ) : null}
        </View>
        {/* Drawn before the sheet, so the sheet hides its lower half. */}
        {playing ? <Horn key={`horn-${round}`} /> : celebrate && reduceMotion ? <Horn still /> : null}
      </Animated.View>
      {sideBySide && !keyboard ? <Switcher tab={tab} hasMe={!!me} unread={unread && tab !== "messages"} onChange={open} bottom={insets.bottom + 24} /> : null}
      </View>

      <View style={[styles.sheet, sideBySide && styles.sheetSide, chatBeside && styles.sheetRow]}>
        <ScrollView
          {...dismissKeyboardOnSwipe}
          ref={scroller}
          style={chatBeside ? { flex: 1 } : undefined}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.sheetContent,
            layout.wide && styles.sheetContentWide,
            { paddingBottom: tab !== "messages" ? (sideBySide ? 40 + insets.bottom : 110 + insets.bottom) : keyboard ? keyboard + 76 : sideBySide ? 100 + insets.bottom : 190 + insets.bottom },
          ]}
        >
          {tab === "me" ? (
            <MeTab ran={ran} starts={starts} tasks={input.tasks} mine={mine} tz={tz} input={input} latest={latest ? { body: latest.body ?? "", sentBy: latest.sender.name, sentAt: latest.sentAt } : null} onOpenMessages={() => open("messages")} />
          ) : tab === "all" ? (
            <AllTab ran={ran} starts={starts} delayMs={delayMs} data={data} tasks={input.tasks} mine={mine} participantId={participant?.id ?? null} tz={tz} current={input.currentTaskId} over={all.over} />
          ) : (
            <ChatTab eventId={eventId} chat={chat.chat} tz={tz} onChanged={() => void chat.reload()} onRetry={chat.retry} />
          )}
        </ScrollView>
        {chatBeside ? (
          // iPad portrait: the team chat always beside the program.
          <View style={styles.chatSide}>
            <Text style={[styles.label, { marginBottom: 12 }]}>Team chat</Text>
            <ScrollView {...dismissKeyboardOnSwipe} ref={chatScroller} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: keyboard ? keyboard + 76 : 90 + insets.bottom }}>
              <ChatTab eventId={eventId} chat={chat.chat} tz={tz} onChanged={() => void chat.reload()} onRetry={chat.retry} />
            </ScrollView>
            {chat.chat.canSend ? <Composer bottom={keyboard ? keyboard + 8 : insets.bottom + 16} onSend={chat.send} /> : null}
          </View>
        ) : null}
        {tab === "messages" && !chatBeside && chat.chat.canSend ? <Composer bottom={keyboard ? keyboard + 8 : sideBySide ? insets.bottom + 16 : insets.bottom + 80} onSend={chat.send} /> : null}
        {keyboard || sideBySide ? null : (
          <Switcher tab={tab} hasMe={!!me} unread={unread && tab !== "messages" && !chatBeside} noMessages={chatBeside} onChange={open} bottom={insets.bottom + 12} />
        )}
      </View>

      {playing && mouth ? (
        <ConfettiBurst key={`confetti-${round}`} x={mouth.x} y={mouth.y} room={mouth.y - insets.top - 24} fall={screen.height - mouth.y} />
      ) : null}
      {undoFor ? <UndoToast key={undoFor} title={undoFor} bottom={insets.bottom + 76} onUndo={() => run("undo")} onDone={clearUndo} /> : null}
      {canDelay ? <DelaySheet visible={delaying} data={data} now={now} onClose={() => setDelaying(false)} onDelayed={onUpdated} /> : null}
      <Menu
        visible={menu}
        top={insets.top + 60}
        declined={declined}
        attending={!!participant}
        onEnd={canRun && input.status === "live" ? endFromMenu : null}
        onClose={() => setMenu(false)}
        onDecline={() => {
          setMenu(false);
          setDeclining(true);
        }}
        onAttend={async () => {
          setMenu(false);
          try {
            await respond("acknowledged", null);
          } catch {
            /* the menu stays available to try again */
          }
        }}
      />
      <DeclineSheet visible={declining} onClose={() => setDeclining(false)} onSend={(reason) => respond("declined", reason).then(() => setDeclining(false))} />
    </View>
  );
}

function RoundButton({ label, color, onPress, children }: { label: string; color: string; onPress(): void; children: React.ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.round, { backgroundColor: color }, pressed && { opacity: 0.7 }]}>
      {children}
    </Pressable>
  );
}

function Countdown({ face, now, fg, sub, expand, zoom = 1 }: { face: Face; now: number; fg: string; sub: string; expand: Animated.Value; zoom?: number }) {
  const big = formatFace(face, now);
  const size = Math.round((big.length <= 5 ? 96 : big.length <= 6 ? 84 : big.length <= 9 ? 56 : 44) * zoom);
  const full = Math.round(size * 1.05);
  // Drawn up (Messages tab): the countdown is scaled down as a whole, like zooming a picture,
  // rather than re-sized letter by letter, so it never reflows or gets cut off mid-animation.
  const scale = expand.interpolate({ inputRange: [0, 1], outputRange: [COMPACT_COUNT / full, 1] });
  const left = face.target !== null && !face.over && face.from !== null && !face.estimated;
  return (
    <View style={[styles.count, { marginTop: 14 }]} accessible accessibilityLiveRegion="none" accessibilityLabel={`${face.caption}. ${face.estimated ? "About " : ""}${big}${left ? " left" : ""}`}>
      <Text style={[styles.caption, { color: sub }]} numberOfLines={1}>
        {face.caption}
      </Text>
      <Animated.View style={{ height: expand.interpolate({ inputRange: [0, 1], outputRange: [COMPACT_COUNT, full] }), alignSelf: "stretch", alignItems: "center" }}>
        <Animated.View style={[styles.bigRow, { height: full, transformOrigin: "50% 0%", transform: [{ scale }] }]}>
          {face.estimated && face.target !== null ? <Text style={[styles.left, { color: sub, marginLeft: 0, marginRight: 6 }]}>about</Text> : null}
          <Text style={[styles.big, { color: fg, fontSize: size, lineHeight: full }]} numberOfLines={1} adjustsFontSizeToFit>
            {/* "1 h 59 min": the units faded, so the numbers stand out. */}
            {face.target === null
              ? big
              : big.split(/(\d[\d:]*)/).map((part, i) =>
                  /\d/.test(part) ? (
                    <Text key={i}>{part}</Text>
                  ) : part ? (
                    <Text key={i} style={{ opacity: 0.3 }}>
                      {part}
                    </Text>
                  ) : null,
                )}
          </Text>
          {left ? <Text style={[styles.left, { color: sub }]}>left</Text> : null}
        </Animated.View>
      </Animated.View>
      {face.from !== null && face.target !== null ? (
        <Fold open={expand} height={BAR_FOLD}>
          <View style={[styles.bar, { backgroundColor: fg === "#ffffff" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.18)" }]}>
            <View style={[styles.barFill, { backgroundColor: fg, width: `${Math.round(faceProgress(face, now) * 100)}%` }]} />
          </View>
        </Fold>
      ) : null}
    </View>
  );
}

function Switcher({ tab, hasMe, unread, onChange, bottom, noMessages = false }: { tab: Tab; hasMe: boolean; unread: boolean; onChange(t: Tab): void; bottom: number; noMessages?: boolean }) {
  const seg = (key: Tab, label: string, content: React.ReactNode) => {
    const on = tab === key;
    return (
      <Pressable
        key={key}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        onPress={() => onChange(key)}
        style={[styles.seg, key === "messages" && styles.segIcon, on && { backgroundColor: PILL_ON }]}
      >
        {content}
      </Pressable>
    );
  };
  const text = (key: Tab, label: string) => <Text style={[styles.segText, tab === key && styles.segTextOn]}>{label}</Text>;
  return (
    <View style={[styles.switcherWrap, { bottom }]} pointerEvents="box-none">
      <View style={styles.switcher} accessibilityRole="tablist">
        {hasMe ? seg("me", "Me", text("me", "Me")) : null}
        {hasMe ? <View style={styles.divider} /> : null}
        {seg("all", "All", text("all", "All"))}
        {noMessages ? null : <View style={styles.divider} />}
        {noMessages ? null : seg(
          "messages",
          unread ? "Messages, unread" : "Messages",
          <View>
            <ChatIcon color={tab === "messages" ? "#ffffff" : "rgba(255,255,255,0.78)"} size={22} />
            {unread ? <View style={styles.unread} /> : null}
          </View>,
        )}
      </View>
    </View>
  );
}

type Input = Parameters<typeof meFace>[0];

function MeTab(props: { ran: Map<string, number>; starts: Map<string, number>; tasks: FaceTask[]; mine: Set<string>; tz: string; input: Input; latest: { body: string; sentBy: string; sentAt: string } | null; onOpenMessages(): void }) {
  const { tasks, mine, tz, input, latest, onOpenMessages } = props;
  const parts = tasks.filter((t) => mine.has(t.id));
  const nextUp = tasks.find((t) => t.status === "upcoming");
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{parts.length === 1 ? "Your part" : "Your parts"}</Text>
      {parts.map((t) => {
        const done = t.status === "done" || t.status === "skipped";
        const onNow = t.status === "in_progress" && t.id === input.currentTaskId;
        const over = onNow && t.actualStartAt !== null && input.now > Date.parse(t.actualStartAt) + t.durationMinutes * 60_000;
        const tag = over ? ["Over time", "#ffffff", "#c62828"] : onNow ? ["On now", "#04210f", colors.live] : input.status === "live" && nextUp?.id === t.id ? ["Up next", "#2a1d00", "#f5b301"] : null;
        return (
          <View key={t.id} style={[styles.card, onNow && { borderColor: over ? "#6b1f1f" : "#1f5c36" }]}>
            <Text style={[styles.cardTime, done && styles.doneText]}>{formatTime(new Date(props.starts.get(t.id) ?? Date.parse(t.plannedStartAt)).toISOString(), tz)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, done && styles.strike]}>{t.title}</Text>
              <Text style={[styles.muted, done && styles.doneText]}>{formatDuration(props.ran.get(t.id) ?? t.durationMinutes)}</Text>
            </View>
            {tag ? <Text style={[styles.tag, { color: tag[1], backgroundColor: tag[2] }]}>{tag[0]}</Text> : null}
          </View>
        );
      })}
      {latest ? (
        <Pressable accessibilityRole="button" accessibilityHint="Opens Messages" onPress={onOpenMessages} style={({ pressed }) => [styles.message, { marginTop: 8 }, pressed && { opacity: 0.75 }]}>
          <View style={styles.messageHead}>
            <Text style={[styles.label, { flex: 1 }]}>Latest message</Text>
            <Text style={styles.muted}>{formatTime(latest.sentAt, tz)}</Text>
          </View>
          <Text style={styles.messageBody}>{latest.body}</Text>
          <Text style={styles.muted}>{latest.sentBy}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function AllTab(props: {
  /** Minutes each finished item actually ran. */
  ran: Map<string, number>;
  starts: Map<string, number>;
  /** How far the start was delayed (0 if not): planned times show struck through. */
  delayMs: number;
  data: EventDetail;
  tasks: FaceTask[];
  mine: Set<string>;
  participantId: string | null;
  tz: string;
  current: string | null;
  over: boolean;
}) {
  const { data, tasks, mine, participantId, tz, current, over } = props;
  if (tasks.length === 0) return <Text style={styles.muted}>The program hasn't been planned yet.</Text>;
  return (
    <View>
      <Text style={[styles.label, { marginBottom: 10 }]}>Program</Text>
      {tasks.map((t, i) => {
        const done = t.status === "done" || t.status === "skipped";
        const isNow = t.id === current && t.status === "in_progress";
        const isMine = mine.has(t.id);
        const people = whoOf(data, data.tasks.find((x) => x.id === t.id)?.assigneeIds ?? [], participantId);
        const dot = isNow ? (over ? "#c62828" : colors.live) : done ? "#3a3f4c" : isMine ? MINE : "#3a3f4c";
        return (
          <Pressable
            key={t.id}
            accessibilityRole="button"
            accessibilityHint="Opens the item"
            onPress={() => router.push({ pathname: "/events/[id]/tasks/[taskId]", params: { id: data.event.id, taskId: t.id } })}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          >
            <View style={styles.rowTimeBox}>
              <Text style={[styles.rowTime, done && styles.doneText]}>{formatTime(new Date(props.starts.get(t.id) ?? Date.parse(t.plannedStartAt)).toISOString(), tz)}</Text>
              {props.delayMs > 0 ? (
                <Text style={styles.rowTimeWas} accessibilityLabel={`was ${formatTime(new Date(Date.parse(t.plannedStartAt) - props.delayMs).toISOString(), tz)}`}>
                  {formatTime(new Date(Date.parse(t.plannedStartAt) - props.delayMs).toISOString(), tz)}
                </Text>
              ) : null}
            </View>
            <View style={styles.rail}>
              <View style={[styles.dot, isNow && styles.dotNow, { backgroundColor: dot }]} />
              {i < tasks.length - 1 ? <View style={styles.line} /> : null}
            </View>
            <View style={styles.rowBody}>
              <Text style={[styles.rowTitle, done && styles.strike]}>
                {t.title}
                {isNow ? <Text style={{ color: over ? colors.danger : colors.live, fontSize: 12 }}>{over ? "  Over time" : "  On now"}</Text> : null}
              </Text>
              <Text style={[styles.rowSub, isMine && !done && { color: MINE }, done && styles.doneText, done && styles.strike]}>
                {people.length ? (
                  <>
                    <WhoText people={people} />
                    {" · "}
                  </>
                ) : null}
                {formatDuration(props.ran.get(t.id) ?? t.durationMinutes)}
              </Text>
            </View>
          </Pressable>
        );
      })}
      <GuestKey names={guestNames(data)} />
    </View>
  );
}

function Menu(props: { visible: boolean; top: number; declined: boolean; attending: boolean; onEnd: (() => void) | null; onClose(): void; onDecline(): void; onAttend(): void }) {
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose}>
      <Pressable style={styles.scrim} onPress={props.onClose} accessibilityLabel="Close menu">
        <View style={[styles.menu, { top: props.top }]} accessibilityRole="menu">
          {props.onEnd ? (
            <Pressable accessibilityRole="menuitem" onPress={props.onEnd} style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: "#26272e" }]}>
              <Text style={[styles.menuText, { color: "#ff9b9b" }]}>End the event</Text>
            </Pressable>
          ) : null}
          {props.attending ? (
            <Pressable
            accessibilityRole="menuitem"
            onPress={props.declined ? props.onAttend : props.onDecline}
            style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: "#26272e" }]}
          >
            <Text style={[styles.menuText, !props.declined && { color: "#ff9b9b" }]}>{props.declined ? "I can make it after all" : "I can't make it"}</Text>
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    </Modal>
  );
}

function DeclineSheet({ visible, onClose, onSend }: { visible: boolean; onClose(): void; onSend(reason: string): Promise<void> }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function send() {
    if (reason.trim().length < 3) return setError("Tell the team why you can't take part.");
    setBusy(true);
    setError(undefined);
    try {
      await onSend(reason.trim());
      setReason("");
    } catch (err) {
      setError(err instanceof ApiError ? (err.fields.reason ?? err.message) : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetScrim}>
        <View style={styles.declineCard}>
          <Text style={styles.declineTitle}>Can't make it?</Text>
          <Text style={styles.muted}>Let the team know why, so they can find someone else.</Text>
          <TextField label="Reason" value={reason} onChangeText={setReason} multiline error={error} />
          <Button label={busy ? "Sending…" : "Tell the team"} onPress={send} disabled={busy} />
          <Button label="Cancel" variant="link" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: "row", alignItems: "flex-end", gap: 10 },
  delay: { height: 60, paddingHorizontal: 20, borderRadius: 30, alignItems: "center", justifyContent: "center", marginTop: 6 },
  delayText: { fontSize: 15, ...font("700") },
  screen: { flex: 1 },
  // iPad layouts.
  screenRow: { flexDirection: "row" },
  pane: { height: "100%" },
  topWide: { paddingHorizontal: 40 },
  topSide: { flex: 1, paddingBottom: 110 },
  centre: { flex: 1, justifyContent: "center" },
  sheetSide: { marginTop: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 32 },
  sheetRow: { flexDirection: "row" },
  sheetContentWide: { paddingHorizontal: 28 },
  chatSide: { width: 360, borderLeftWidth: 1, borderLeftColor: "#1b1d24", paddingTop: 26, paddingHorizontal: 18 },
  top: { paddingHorizontal: 20 },
  topRow: { flexDirection: "row", justifyContent: "space-between" },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  glyph: { fontSize: 34, lineHeight: 38, marginTop: -4, marginLeft: -2, ...font("400") },
  kebab: { gap: 3, alignItems: "center" },
  kebabDot: { width: 4, height: 4, borderRadius: 2 },
  count: { alignItems: "center", gap: 6 },
  caption: { fontSize: 15, ...font("600"), textAlign: "center" },
  bigRow: { flexDirection: "row", alignItems: "baseline", maxWidth: "100%" },
  big: { letterSpacing: -3, fontVariant: ["tabular-nums"], ...font("800"), flexShrink: 1 },
  left: { fontSize: 20, marginLeft: 6, ...font("700") },
  bar: { alignSelf: "stretch", height: 5, borderRadius: 3, overflow: "hidden", marginTop: 6, marginHorizontal: 24 },
  barFill: { height: 5 },
  sheet: { flex: 1, marginTop: -28, backgroundColor: "#000000", borderTopLeftRadius: 32, borderTopRightRadius: 32, overflow: "hidden" },
  sheetContent: { padding: 20, paddingTop: 26 },
  stack: { gap: 12 },
  label: { color: colors.muted, fontSize: 12, letterSpacing: 0.9, textTransform: "uppercase", ...font("700") },
  muted: { color: colors.muted, fontSize: 13, ...font("400") },
  card: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#23252e" },
  cardTime: { width: 66, color: colors.muted, fontSize: 13, ...font("700") },
  cardTitle: { color: colors.text, fontSize: 16, ...font("700") },
  tag: { fontSize: 12, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10, overflow: "hidden", ...font("700") },
  strike: { textDecorationLine: "line-through" },
  doneText: { color: "#6b7180" },
  message: { padding: 14, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#23252e", gap: 6 },
  messageHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  messageBody: { color: colors.text, fontSize: 15, lineHeight: 21, ...font("400") },
  row: { flexDirection: "row", gap: 12, minHeight: 64 },
  rowTimeBox: { width: 62 },
  rowTime: { color: colors.muted, fontSize: 13, paddingTop: 2, ...font("600") },
  rowTimeWas: { color: "#6b7180", fontSize: 11, textDecorationLine: "line-through", ...font("500") },
  delayed: { alignSelf: "center", height: 26, lineHeight: 20, fontSize: 12, letterSpacing: 0.6, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 13, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.18)", ...font("800") },
  rail: { width: 12, alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  dotNow: { width: 12, height: 12, borderRadius: 6 },
  line: { flex: 1, width: 2, backgroundColor: "#1f2330", marginTop: 4 },
  rowBody: { flex: 1, paddingBottom: 18 },
  rowTitle: { color: colors.text, fontSize: 16, ...font("700") },
  rowSub: { color: colors.muted, fontSize: 13, marginTop: 3, ...font("400") },
  switcherWrap: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  switcher: { flexDirection: "row", alignItems: "center", gap: 2, padding: 4, borderRadius: 26, backgroundColor: PILL, shadowColor: "#000", shadowOpacity: 0.6, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  seg: { height: 44, minWidth: 76, paddingHorizontal: 16, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  segIcon: { minWidth: 60 },
  segText: { color: "rgba(255,255,255,0.78)", fontSize: 16, ...font("600") },
  segTextOn: { color: "#ffffff", ...font("700") },
  divider: { width: 1, height: 22, backgroundColor: "#24073a" },
  unread: { position: "absolute", top: -2, right: -4, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.live, borderWidth: 2, borderColor: PILL },
  unreadInline: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.live },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  menu: { position: "absolute", right: 20, minWidth: 230, padding: 6, borderRadius: 18, backgroundColor: "#1b1c22", borderWidth: 1, borderColor: "#2f3240" },
  menuItem: { minHeight: 48, justifyContent: "center", paddingHorizontal: 12, borderRadius: 12 },
  menuText: { color: colors.text, fontSize: 16, ...font("600") },
  sheetScrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  declineCard: { backgroundColor: "#101116", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40, gap: 12 },
  declineTitle: { color: colors.text, fontSize: 20, ...font("800") },
});


/**
 * Folds its content away (height and fade) as `open` goes from 1 to 0. The height is fixed and
 * known, never measured: measuring while folded could record a wrong height (nothing, or a thin
 * strip), and the content then reopened to that.
 */
function Fold({ open, height, children }: { open: Animated.Value; height: number; children: React.ReactNode }) {
  return (
    <Animated.View style={{ alignSelf: "stretch", height: open.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), opacity: open, overflow: "hidden" }} pointerEvents="box-none">
      <View style={{ height }}>{children}</View>
    </Animated.View>
  );
}

/** Heights of what folds away on the Messages tab: the badge (14 gap + 26), the controls (14 gap + 6 + 60), the progress bar (6 + 5). */
const BADGE_FOLD = 40;
const CONTROLS_FOLD = 80;
const BAR_FOLD = 11;
/** The countdown's height when drawn up. */
const COMPACT_COUNT = 38;
