import { router, useLocalSearchParams } from "expo-router";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLayout } from "../../lib/layout";
import { ArchivedList } from "../archived";
import { ArchiveIcon, InboxLargeIcon, SparkleIcon } from "../../components/TabIcons";
import { useInbox } from "../../inbox/InboxProvider";
import type { InboxAction, InboxData, InboxItem } from "../../inbox/types";
import { ApiError, api } from "../../lib/api";
import { colors, font, radius, space } from "../../theme";
import { dismissKeyboardOnSwipe } from "../../lib/keyboard";
import { useNow } from "../../lib/useNow";

const ago = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** What a card says it did once handled, before " Moved to Archived." */
const DONE: Partial<Record<InboxAction, string>> = {
  approve: "Program approved.",
  let_in: "Let in.",
  decline_join: "Request declined.",
  confirm: "You're confirmed.",
  decline_part: "Sent to the team.",
  join_team: "Joined the team.",
  decline_invite: "Invitation declined.",
  dismiss: "Dismissed.",
};
const Handled = createContext<(message: string) => void>(() => undefined);

/** Inbox Zero's tray: dark on purpose, so the empty Inbox reads as empty. */
const ZERO = "#3a3550";
/** Its words: still a soft, dim lavender, but readable (5:1 on black). */
const ZERO_TEXT = "#7d7896";

/** Things waiting on you, across your teams. Items move to Archived once handled. */
export default function Inbox() {
  const { data, error, refreshing, refresh, setData } = useInbox();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const list = useRef<FlatList<InboxItem>>(null);
  // A note whose moment passes while the Inbox is open goes at once; the next load archives it.
  const now = useNow(30_000);
  const items = (data?.items ?? []).filter((i) => !i.until || Date.parse(i.until.at) > now);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = (message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  };
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Opened from a push: scroll to that item and count it as seen.
  useEffect(() => {
    if (!focus || !data) return;
    const index = data.items.findIndex((i) => i.key === focus);
    if (index >= 0) {
      list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.2 });
      void api<InboxData>("/me/inbox/read", { method: "POST", body: { keys: [focus] } })
        .then(setData)
        .catch(() => undefined);
    }
  }, [focus, data?.items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  async function markAllRead() {
    try {
      setData(await api<InboxData>("/me/inbox/read", { method: "POST", body: {} }));
    } catch {
      Alert.alert("Couldn't update", "Check your connection and try again.");
    }
  }

  // iPad in landscape: Archived is a column on the right, so a note visibly moves across.
  const { wide, landscape } = useLayout();
  const sideBySide = wide && landscape;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={sideBySide ? styles.wideRow : { flex: 1 }}>
      <View style={sideBySide ? styles.wideInbox : { flex: 1 }}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Inbox
        </Text>
        {sideBySide ? null : (
          <Pressable onPress={() => router.push("/archived")} style={({ pressed }) => [styles.archivedButton, pressed && styles.pressed]} accessibilityRole="button">
            <ArchiveIcon color={colors.text} size={20} />
            <Text style={styles.archivedText}>Archived</Text>
          </Pressable>
        )}
      </View>
      {items.length > 0 ? (
        <View style={styles.subline}>
          <Text style={styles.count}>{items.length === 1 ? "1 needs you" : `${items.length} need you`}</Text>
          {data && data.unread > 0 ? (
            <Pressable onPress={markAllRead} hitSlop={10} accessibilityRole="button">
              <Text style={styles.markRead}>Mark all read</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Handled.Provider value={showToast}>
      <FlatList {...dismissKeyboardOnSwipe}
        ref={list}
        data={items}
        keyExtractor={(i) => i.key}
        renderItem={({ item }) => <InboxCard item={item} highlighted={item.key === focus} />}
        ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
        contentContainerStyle={styles.content}
        onScrollToIndexFailed={() => undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}
        ListEmptyComponent={
          !data && !error ? (
            <ActivityIndicator color={colors.muted} style={{ marginTop: space.xxl }} />
          ) : error ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>Couldn't load your Inbox</Text>
              <Text style={styles.emptyBody}>{error.message}</Text>
            </View>
          ) : (
            <InboxZero />
          )
        }
      />
      </Handled.Provider>
      </View>
      {sideBySide ? (
        <View style={styles.wideArchived}>
          <ArchivedList embedded version={`${items.map((i) => i.key).join(",")}|${toast ?? ""}`} />
        </View>
      ) : null}
      </View>
      {toast && !sideBySide ? (
        <View style={styles.toast} accessibilityLiveRegion="polite" accessibilityRole="alert">
          <Text style={styles.toastText}>{toast} Moved to Archived.</Text>
          <Pressable
            onPress={() => {
              setToast(null);
              router.push("/archived");
            }}
            hitSlop={10}
            accessibilityRole="button"
          >
            <Text style={styles.toastLink}>View</Text>
          </Pressable>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/** Nothing waiting: the words sit in the middle with the tray just above, all in a dim purple. */
function InboxZero() {
  return (
    <View style={styles.zero}>
      <View style={styles.zeroWords}>
        <View style={styles.zeroTray} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <InboxLargeIcon color={ZERO} />
          <View style={styles.sparkle}>
            <SparkleIcon color="#b98af5" size={26} />
          </View>
        </View>
        <Text style={styles.zeroTitle} accessibilityRole="header">
          Inbox Zero
        </Text>
        <Text style={styles.zeroBody}>Everything that needed you is handled.</Text>
      </View>
    </View>
  );
}

const LABELS: Record<InboxAction, string> = {
  approve: "Approve",
  open: "Open",
  let_in: "Let in",
  decline_join: "Decline",
  confirm: "I'll be there",
  decline_part: "Can't make it",
  join_team: "Join team",
  decline_invite: "Decline",
  dismiss: "Dismiss",
};
const PRIMARY = new Set<InboxAction>(["approve", "let_in", "confirm", "join_team"]);

function InboxCard({ item, highlighted }: { item: InboxItem; highlighted: boolean }) {
  const { setData, refresh } = useInbox();
  const handled = useContext(Handled);
  const [busy, setBusy] = useState<InboxAction | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  const openEvent = () => {
    if (!item.eventId) return;
    router.push({ pathname: "/events/[id]", params: { id: item.eventId, team: item.teamName } });
  };

  /** Runs an action; the API call either returns the new Inbox or we reload it. */
  async function run(action: InboxAction, call: () => Promise<unknown>) {
    setBusy(action);
    try {
      const res = await call();
      if (res && typeof res === "object" && "items" in res) setData(res as InboxData);
      else await refresh();
      const done = DONE[action];
      if (done) handled(done);
    } catch (err) {
      Alert.alert("Couldn't do that", err instanceof ApiError ? err.message : "Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  function press(action: InboxAction) {
    const { ref } = item;
    switch (action) {
      case "open":
        if (ref.noteId) void run(action, () => api(`/me/inbox/notes/${ref.noteId}/done`, { method: "POST", body: { action: "open" } }));
        else void api("/me/inbox/read", { method: "POST", body: { keys: [item.key] } }).then((d) => setData(d as InboxData)).catch(() => undefined);
        openEvent();
        return;
      case "dismiss":
        return void run(action, () => api(`/me/inbox/notes/${ref.noteId}/done`, { method: "POST", body: { action: "dismiss" } }));
      case "approve":
        return Alert.alert("Approve this program?", "Everyone on it will be emailed their part.", [
          { text: "Cancel", style: "cancel" },
          { text: "Approve", onPress: () => void run(action, () => api(`/events/${item.eventId}/approve`, { method: "POST" })) },
        ]);
      case "let_in":
        return void run(action, () => api(`/teams/${item.teamId}/members/${ref.membershipId}/approve`, { method: "POST", body: {} }));
      case "decline_join":
        return Alert.alert("Decline this request?", "They won't join the team.", [
          { text: "Cancel", style: "cancel" },
          { text: "Decline", style: "destructive", onPress: () => void run(action, () => api(`/teams/${item.teamId}/members/${ref.membershipId}`, { method: "DELETE" })) },
        ]);
      case "confirm":
        return void run(action, () => api(`/events/${item.eventId}/response`, { method: "POST", body: { response: "acknowledged" } }));
      case "decline_part":
        return setDeclining(true);
      case "join_team":
        return void run(action, () => api(`/me/invites/${ref.inviteId}/accept`, { method: "POST" }));
      case "decline_invite":
        return void run(action, () => api(`/me/invites/${ref.inviteId}/decline`, { method: "POST" }));
    }
  }

  const tappable = !!item.eventId;
  return (
    <Pressable
      onPress={tappable ? () => press("open") : undefined}
      disabled={!tappable}
      style={({ pressed }) => [styles.card, highlighted && styles.highlighted, pressed && styles.pressed]}
      accessibilityRole={tappable ? "button" : undefined}
      accessibilityHint={tappable ? "Opens the event" : undefined}
    >
      <View style={styles.cardTop}>
        <Text style={styles.team} numberOfLines={1}>
          {item.teamName}
        </Text>
        <View style={styles.meta}>
          <Text style={styles.time}>{ago(item.at)}</Text>
          {item.unread ? <View style={styles.unreadDot} accessibilityLabel="Unread" /> : null}
        </View>
      </View>
      <Text style={styles.cardTitle}>{item.title}</Text>
      <Text style={styles.cardBody}>{item.body}</Text>
      {item.until ? <UntilChip until={item.until} /> : null}

      {declining ? (
        <View style={styles.declineBox}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Tell the team why"
            placeholderTextColor="#6b6e78"
            style={styles.input}
            autoFocus
            maxLength={500}
          />
          <View style={styles.actions}>
            <ActionButton
              label="Send"
              primary
              busy={busy === "decline_part"}
              disabled={reason.trim().length < 3}
              onPress={() =>
                void run("decline_part", () => api(`/events/${item.eventId}/response`, { method: "POST", body: { response: "declined", reason: reason.trim() } }))
              }
            />
            <ActionButton label="Cancel" onPress={() => setDeclining(false)} />
          </View>
        </View>
      ) : (
        <View style={styles.actions}>
          {item.actions.map((a) => (
            <ActionButton key={a} label={LABELS[a]} primary={PRIMARY.has(a)} busy={busy === a} disabled={busy !== null} onPress={() => press(a)} />
          ))}
        </View>
      )}
    </Pressable>
  );
}

/** "Until it starts · 6:00 PM today": when this stops mattering. Amber in the last hour. */
function UntilChip({ until }: { until: NonNullable<InboxItem["until"]> }) {
  const now = useNow(30_000);
  const at = Date.parse(until.at);
  const when = untilTime(at, now);
  const text = until.reason === "resend" ? `Until you send it again, or ${when}` : until.reason === "end" ? `Until it ends · ${when}` : `Until it starts · ${when}`;
  const soon = at - now < 60 * 60 * 1000;
  return (
    <View style={[styles.until, soon && styles.untilSoon]}>
      <Text style={[styles.untilText, soon && styles.untilTextSoon]}>{text}</Text>
    </View>
  );
}

/** "6:00 PM today", "7:00 AM tomorrow", "Fri 5:00 PM", "20 Dec, 9:30 AM". */
function untilTime(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
  const dayStart = (ms: number) => new Date(new Date(ms).toDateString()).getTime();
  const days = Math.round((dayStart(at) - dayStart(now)) / 86_400_000);
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} tomorrow`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

function ActionButton({ label, primary, busy, disabled, onPress }: { label: string; primary?: boolean; busy?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.action, primary && styles.actionPrimary, (pressed || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button"
    >
      {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={[styles.actionText, primary && styles.actionTextPrimary]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // iPad landscape: Inbox and Archived side by side.
  wideRow: { flex: 1, flexDirection: "row" },
  wideInbox: { flex: 1.25 },
  wideArchived: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: "#1b1d24" },
  safe: { flex: 1, backgroundColor: "transparent" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: space.md },
  title: { color: colors.text, fontSize: 30, ...font("800") },
  archivedButton: { minHeight: 44, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  archivedText: { color: colors.text, fontSize: 14, ...font("600") },
  subline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.xl, paddingBottom: space.md },
  count: { color: colors.muted, fontSize: 14, ...font("400") },
  zero: { flex: 1, alignItems: "center", justifyContent: "center" },
  zeroWords: { alignItems: "center", gap: 12 },
  // Above the words, not part of the centring (as designed): the tray's bottom edge sits just over the heading.
  zeroTray: { position: "absolute", top: -98, width: 104, height: 104 },
  sparkle: { position: "absolute", top: -6, right: -14 },
  zeroTitle: { color: ZERO_TEXT, fontSize: 22, letterSpacing: -0.2, ...font("700") },
  zeroBody: { color: ZERO_TEXT, fontSize: 15, lineHeight: 22, maxWidth: 290, textAlign: "center", ...font("400") },
  toast: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: 12,
    paddingHorizontal: space.lg,
    borderRadius: 14,
    backgroundColor: "#1f1838",
    borderWidth: 1,
    borderColor: "#3b2a63",
    boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
  },
  toastText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 19, ...font("400") },
  toastLink: { color: "#c48cff", fontSize: 14, ...font("700") },
  markRead: { color: "#c48cff", fontSize: 14, ...font("600") },
  content: { paddingHorizontal: space.xl, paddingBottom: space.xxl, flexGrow: 1 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: 6 },
  highlighted: { borderColor: colors.accent },
  pressed: { opacity: 0.85 },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  until: { alignSelf: "flex-start", marginTop: 2, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: "#1f2027" },
  untilSoon: { backgroundColor: "#2a2008" },
  untilText: { color: "#c9cad1", fontSize: 12, ...font("600") },
  untilTextSoon: { color: "#fbd56b" },
  team: { flex: 1, color: colors.muted, fontSize: 12, ...font("600"), textTransform: "uppercase", letterSpacing: 0.5 },
  meta: { flexDirection: "row", alignItems: "center", gap: 6 },
  time: { color: colors.muted, fontSize: 12, ...font("400") },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#b98af5" },
  cardTitle: { color: colors.text, fontSize: 16, lineHeight: 21, ...font("600") },
  cardBody: { color: colors.muted, fontSize: 14, lineHeight: 20, ...font("400") },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.sm },
  action: { minHeight: 38, paddingHorizontal: space.lg, borderRadius: 999, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border },
  actionPrimary: { backgroundColor: colors.accent, borderColor: colors.accent },
  actionText: { color: colors.text, fontSize: 14, ...font("600") },
  actionTextPrimary: { color: "#ffffff" },
  declineBox: { gap: space.xs, marginTop: space.sm },
  input: { minHeight: 42, borderRadius: radius.md, backgroundColor: "#17181d", color: colors.text, paddingHorizontal: space.md, fontSize: 15, ...font("400") },
  empty: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: space.sm, marginTop: space.md },
  emptyTitle: { color: colors.text, fontSize: 16, ...font("600") },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 20, ...font("400") },
});
