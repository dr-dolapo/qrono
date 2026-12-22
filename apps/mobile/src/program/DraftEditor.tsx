import { Stack, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  LayoutAnimation,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  Vibration,
  View,
  type GestureResponderEvent,
  type ScrollViewInstance,
  type TextInputInstance,
  type PanResponderGestureState,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OfflineBanner } from "../components/OfflineBanner";
import type { EventDetail } from "../events/types";
import { ApiError, api } from "../lib/api";
import { removeCache } from "../lib/cache";
import { useOnline } from "../lib/connectivity";
import { formatDuration, formatTime, toZoned } from "../lib/time";
import { useLiveEvent, type Editor } from "../live/useLiveEvent";
import { ApprovalPanel } from "../events/ApprovalPanel";
import { dismissKeyboardOnSwipe, swipeDownToDismiss, useKeyboardHeight } from "../lib/keyboard";
import { colors, font } from "../theme";
import { DetailsSheet } from "./DetailsSheet";
import { ItemSheet, whoBody, type ItemChanges } from "./ItemSheet";
import { useTeamPeople } from "./people";
import { SendSheet } from "./SendSheet";
import { GuestKey, WhoText, guestNames, whoLabel, whoOf } from "../components/Who";
import { useLayout } from "../lib/layout";

type Task = EventDetail["tasks"][number];
// Each item is a card; ROW is the distance from one card to the next (card + gap), used for dragging.
const GAP = 8;
const ROW = 76;
const CARD = ROW - GAP;
// A faint wash of the brand purple, so cards stand off the black without shouting.
const CARD_BG = "#161021";
/** Colours for other editors' markers, picked by name so each person keeps theirs. */
const EDITOR_COLORS = ["#0e7490", "#b45309", "#7c3aed", "#be185d", "#15803d"];
const colorFor = (userId: string) => EDITOR_COLORS[[...userId].reduce((n, c) => n + c.charCodeAt(0), 0) % EDITOR_COLORS.length]!;

/**
 * Building a program on a phone (O1, the quick-add list). Type a title and press return: it's
 * added and the next line is ready (paste a list, and each line becomes an item). Missing
 * lengths and people show as dashed "+ length" / "+ who"; tap an item to fill them in. Drag
 * the grip to reorder. Other Admins and Planners editing the same draft show up live, with a
 * marker on the item they have open. Editing needs a connection; the draft stays readable offline.
 */
export function DraftEditor({ data, onUpdated, refresh, savedAt }: { data: EventDetail; onUpdated(d: EventDetail): void; refresh(): void; savedAt: number | null }) {
  const insets = useSafeAreaInsets();
  const online = useOnline();
  const eventId = data.event.id;
  const path = `/events/${encodeURIComponent(eventId)}`;
  const { people, addGuest } = useTeamPeople(data.event.teamId);
  // Several services on one day: "All" changes every service; a time changes only that one.
  const params = useLocalSearchParams<{ for?: string }>();
  const group = data.group ?? null;
  const scopeAll = !!group && params.for !== "one";
  const scope = group
    ? scopeAll
      ? { label: `all ${group.services.length} services`, all: true }
      : { label: `the ${formatTime(data.event.startAt, data.event.timezone)} service`, all: false }
    : null;
  const q = (url: string) => (scopeAll ? `${url}${url.includes("?") ? "&" : "?"}for=all` : url);
  /** Sending or publishing on All: the other services at the same stage follow. */
  async function toAll(action: "/submit" | "/publish", body: object) {
    await api(`${path}${action}`, { body });
    if (!scopeAll || !group) return;
    for (const s of group.services) {
      if (s.eventId === eventId || s.status !== data.event.status) continue;
      await api(`/events/${encodeURIComponent(s.eventId)}${action}`, { body }).catch(() => undefined);
    }
  }

  // Editing together: everyone's changes show up straight away, with who has which item open.
  const [editors, setEditors] = useState<Editor[]>([]);
  const { sendEditing } = useLiveEvent(eventId, (msg) => {
    if (msg.type === "plan-changed") refresh();
    if (msg.type === "presence") setEditors(msg.editors);
  });
  const others = editors.filter((e) => e.userId !== data.me.userId);

  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = (id: string | null) => {
    setOpenId(id);
    sendEditing(id);
  };

  /** Runs a change and shows the updated program (or what went wrong). */
  const change = useCallback(
    async (run: () => Promise<EventDetail>) => {
      setError(null);
      try {
        onUpdated(await run());
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't save. Check your connection and try again.");
        throw err;
      }
    },
    [onUpdated],
  );

  // ── Quick add ──
  const keyboard = useKeyboardHeight();
  // iPad landscape: the item editor sits in a panel beside the agenda (portrait keeps the sheet).
  const layout = useLayout();
  const panel = layout.landscape;
  const dockSwipe = useMemo(swipeDownToDismiss, []);
  const list = useRef<ScrollViewInstance>(null);
  // While adding items, keep the newest in view just above the add bar.
  const follow = useRef(false);
  useEffect(() => {
    if (keyboard) list.current?.scrollToEnd({ animated: true });
  }, [keyboard]);
  const [draft, setDraft] = useState("");
  const input = useRef<TextInputInstance>(null);
  // A brand-new program opens ready to type: cursor in "Add an item", keyboard up.
  const startedEmpty = useRef(data.tasks.length === 0);
  useEffect(() => {
    if (!startedEmpty.current || !online) return;
    const t = setTimeout(() => input.current?.focus(), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // New items show in the list the moment return is pressed, and save in the background, one
  // after another so they keep their order. If one doesn't save, it stays, with Retry.
  const [pending, setPending] = useState<Pending[]>([]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const save = async (item: Pending) => {
    try {
      const updated = await api<EventDetail>(q(`${path}/tasks`), { body: { title: item.title } });
      // The saved row takes the new row's place, in the same render, so nothing flickers.
      LayoutAnimation.configureNext(SWAP);
      onUpdated(updated);
      setPending((list) => list.filter((p) => p.key !== item.key));
    } catch {
      setPending((list) => list.map((p) => (p.key === item.key ? { ...p, failed: true } : p)));
    }
  };
  const enqueue = (item: Pending) => {
    queue.current = queue.current.then(() => save(item));
  };
  function addTitles(titles: string[]) {
    const items = titles
      .map((t) => t.trim())
      .filter(Boolean)
      .map((title, i) => ({ key: `new-${Date.now()}-${i}`, title: title.slice(0, 120), failed: false }));
    if (items.length === 0) return;
    // A light tick, so it feels accepted. (Android only: iPhones can only do a long buzz without the haptics library.)
    if (Platform.OS === "android") Vibration.vibrate(12);
    LayoutAnimation.configureNext(ARRIVE);
    follow.current = true;
    setTimeout(() => (follow.current = false), 1500);
    setPending((list) => [...list, ...items]);
    items.forEach(enqueue);
  }
  const retry = (item: Pending) => {
    setPending((list) => list.map((p) => (p.key === item.key ? { ...p, failed: false } : p)));
    enqueue({ ...item, failed: false });
  };
  const discard = (item: Pending) => {
    LayoutAnimation.configureNext(SWAP);
    setPending((list) => list.filter((p) => p.key !== item.key));
  };
  const onDraftChange = (text: string) => {
    // A pasted list: each line becomes an item.
    if (text.includes("\n")) {
      setDraft("");
      addTitles(text.split(/\r?\n/));
    } else setDraft(text);
  };

  // ── Item edits show straight away ──
  // Saving an item closes its sheet at once; the change shows on the card while it saves in the
  // background, and quietly gives way to the server's copy when that arrives.
  type Edit = { token: number; title: string; durationMinutes: number | null; stageId: string | null; who: ItemChanges["who"] };
  const [edits, setEdits] = useState<Map<string, Edit>>(() => new Map());
  const editToken = useRef(0);
  const view = useMemo(() => {
    if (!edits.size) return data;
    const participants = [...data.participants];
    const idFor = (p: ItemChanges["who"][number]) => {
      const found = participants.find((x) => (p.kind === "member" ? x.userId === p.userId : x.contactId === p.contactId));
      if (found) return found.id;
      const id = `tmp-${p.kind === "member" ? p.userId : p.contactId}`;
      participants.push({ id, name: p.name, kind: p.kind === "member" ? "member" : "guest", userId: p.kind === "member" ? p.userId : null, contactId: p.kind === "contact" ? p.contactId : null, email: p.email });
      return id;
    };
    const tasks = data.tasks.map((t) => {
      const e = edits.get(t.id);
      return e ? { ...t, title: e.title, durationMinutes: e.durationMinutes, stageId: e.stageId, assigneeIds: e.who.map(idFor) } : t;
    });
    return { ...data, tasks, participants };
  }, [data, edits]);

  // ── Reorder (drag the grip) ──
  const tasks = view.tasks;
  const [order, setOrder] = useState<string[] | null>(null);
  // ── Swipe left to delete, with 3 seconds to undo ──
  // The row goes straight away; it's only deleted on the server once the undo time is up.
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const commitRef = useRef<() => void>(() => undefined);
  // Deleted items stay hidden until the server's copy no longer has them (no reappearing).
  const [deleted, setDeleted] = useState<Set<string>>(() => new Set());
  commitRef.current = () => {
    if (!removing) return;
    const id = removing.id;
    setDeleted((d) => new Set(d).add(id));
    setRemoving(null);
    change(() => api<EventDetail>(q(`${path}/tasks/${encodeURIComponent(id)}`), { method: "DELETE" })).catch(() => {
      // It didn't delete: bring it back (the error shows above the list).
      LayoutAnimation.configureNext(ARRIVE);
      setDeleted((d) => {
        const next = new Set(d);
        next.delete(id);
        return next;
      });
    });
  };
  const removeItem = (t: Task) => {
    // Deleting another while one is waiting: the first one goes now.
    if (removing) commitRef.current();
    LayoutAnimation.configureNext(SWAP);
    setSwiped(null);
    setRemoving({ id: t.id, title: t.title });
  };
  const undoRemove = () => {
    LayoutAnimation.configureNext(ARRIVE);
    setRemoving(null);
  };
  // Leaving the screen with a delete waiting: it goes through.
  useEffect(() => () => commitRef.current(), []);

  const shown = useMemo(
    () => (order ? order.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t) : tasks).filter((t) => t.id !== removing?.id && !deleted.has(t.id)),
    [order, tasks, removing, deleted],
  );
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const target = drag ? Math.max(0, Math.min(shown.length - 1, drag.from + Math.round(drag.dy / ROW))) : null;
  const dropRef = useRef<(from: number, to: number) => void>(() => undefined);
  dropRef.current = (from, to) => {
    if (from === to) return;
    const ids = shown.map((t) => t.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    setOrder(ids);
    change(() => api<EventDetail>(q(`${path}/tasks/order`), { method: "PUT", body: { taskIds: ids } }))
      .catch(() => undefined)
      .finally(() => setOrder(null));
  };
  // One drag handler per card, kept across renders. (Making a new one on every render lost the
  // finger as soon as the drag re-rendered the list, so the handle never moved.) It claims the
  // touch before the list can start scrolling.
  const live = useRef({ online, shown });
  live.current = { online, shown };
  const grips = useRef(new Map<string, ReturnType<typeof PanResponder.create>>());
  const dragFrom = useRef(0);
  const grip = (id: string) => {
    let handler = grips.current.get(id);
    if (!handler) {
      handler = PanResponder.create({
        onStartShouldSetPanResponder: () => live.current.online,
        onStartShouldSetPanResponderCapture: () => live.current.online,
        onMoveShouldSetPanResponderCapture: () => live.current.online,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          dragFrom.current = live.current.shown.findIndex((t) => t.id === id);
          if (Platform.OS === "android") Vibration.vibrate(10);
          setDrag({ from: dragFrom.current, dy: 0 });
        },
        onPanResponderMove: (_e: GestureResponderEvent, g: PanResponderGestureState) => setDrag({ from: dragFrom.current, dy: g.dy }),
        onPanResponderRelease: (_e, g) => {
          const from = dragFrom.current;
          const to = Math.max(0, Math.min(live.current.shown.length - 1, from + Math.round(g.dy / ROW)));
          setDrag(null);
          dropRef.current(from, to);
        },
        onPanResponderTerminate: () => setDrag(null),
      });
      grips.current.set(id, handler);
    }
    return handler;
  };

  // ── Saving an item from its sheet ──
  const openTask = tasks.find((t) => t.id === openId) ?? null;
  async function saveItem(c: ItemChanges) {
    const id = c.taskId ?? openTask?.id;
    if (!id) return;
    const token = ++editToken.current;
    setEdits((m) => new Map(m).set(id, { token, ...c }));
    const settle = () =>
      setEdits((m) => {
        if (m.get(id)?.token !== token) return m;
        const next = new Map(m);
        next.delete(id);
        return next;
      });
    // In the background: the server's copy replaces the edit in the same render, so nothing flickers.
    // If it doesn't save, the card goes back to what was saved and the error shows above the list.
    change(() =>
      api<EventDetail>(q(`${path}/tasks/${encodeURIComponent(id)}`), {
        method: "PATCH",
        body: { title: c.title, durationMinutes: c.durationMinutes, stageId: c.stageId, ...whoBody(c.who) },
      }),
    )
      .catch(() => undefined)
      .finally(settle);
  }

  // ── What's still missing, and sending ──
  const missing = tasks.filter((t) => t.durationMinutes === null || t.assigneeIds.length === 0).length;
  const inReview = data.event.status === "review";
  const canSend = !inReview && (data.permissions.canSubmit || data.permissions.canPublish);
  const status = inReview
    ? data.permissions.canApprove
      ? "Changes show up for everyone straight away. Approve when it's ready."
      : `Waiting for approval${data.approvers.length ? ` from ${data.approvers.map((a) => a.name.split(" ")[0]).join(" or ")}` : ""}. You can keep editing; they'll approve what's here.`
    : tasks.length === 0 && pending.length === 0
      ? ""
      : missing
        ? `${missing === 1 ? "1 item needs" : `${missing} items need`} a length or someone to run it`
        : data.team?.requireApproval
          ? "Ready to send for approval"
          : "Ready to publish";
  const ready = canSend && tasks.length > 0 && missing === 0 && online;
  async function publish() {
    Alert.alert("Publish this program?", "Everyone on it is told by email and in the app.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Publish",
        onPress: () => void change(async () => (await toAll("/publish", {}), api<EventDetail>(path))).catch(() => undefined),
      },
    ]);
  }

  const when = toZoned(data.event.startAt, data.event.timezone);
  const dateLine = `${new Date(`${when.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })} · ${formatTime(data.event.startAt, data.event.timezone)}`;

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ paddingTop: insets.top }}>
        <OfflineBanner savedAt={savedAt} />
      </View>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={styles.round}>
          <Text style={styles.glyph}>‹</Text>
        </Pressable>
        <Pressable style={styles.headCentre} onPress={() => setDetails(true)} accessibilityRole="button" accessibilityHint="Edit the name, date and start time">
          <View style={styles.nameRow}>
            {/* One size for every name; past 17 characters it ends in "…". */}
            <Text style={styles.name} numberOfLines={1} accessibilityLabel={data.event.name}>
              {data.event.name.length > 17 ? `${data.event.name.slice(0, 17).trimEnd()}…` : data.event.name}
            </Text>
            <Text style={[styles.pill, inReview && styles.pillReview]}>{inReview ? "In review" : "Draft"}</Text>
          </View>
          <Text style={styles.when} numberOfLines={1}>
            {dateLine}
          </Text>
        </Pressable>
        {others.length ? (
          <View style={styles.avatars} accessible accessibilityLabel={`${others.map((o) => o.name).join(" and ")} ${others.length === 1 ? "is" : "are"} also editing`}>
            {others.slice(0, 3).map((o) => (
              <View key={o.userId} style={[styles.avatar, { backgroundColor: colorFor(o.userId) }]}>
                <Text style={styles.avatarText}>{initials(o.name)}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Program details" onPress={() => setDetails(true)} style={styles.round}>
          <Text style={[styles.glyph, { fontSize: 20, marginTop: -8 }]}>…</Text>
        </Pressable>
      </View>

      {group ? <ServiceTabs group={group} eventId={eventId} timeZone={data.event.timezone} scopeAll={scopeAll} /> : null}

      {/* iPad landscape: the agenda on the left, the tapped item's details in a panel on the right. */}
      <View style={panel ? styles.wideRow : { flex: 1 }}>
      {/* The list scrolls; "Add an item" is docked at the bottom and rides up with the keyboard
          (like a chat composer), so it can never end up hidden behind it. */}
      <View style={{ flex: 1 }}>
        <ScrollView {...dismissKeyboardOnSwipe}
          ref={list}
          scrollEnabled={!drag}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
          onContentSizeChange={() => {
            if (follow.current) list.current?.scrollToEnd({ animated: true });
          }}
        >
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {shown.map((t, i) => {
            const editor = others.find((o) => o.taskId === t.id);
            let shift = 0;
            if (drag && target !== null && i !== drag.from) {
              if (drag.from < target && i > drag.from && i <= target) shift = -ROW;
              if (drag.from > target && i < drag.from && i >= target) shift = ROW;
            }
            const dragging = drag?.from === i;
            const who = whoOf(view, t.assigneeIds);
            return (
              <View
                key={t.id}
                style={[
                  styles.row,
                  { transform: [{ translateY: dragging ? drag!.dy : shift }] },
                  dragging && styles.rowDragging,
                  panel && openId === t.id && styles.rowOpen,
                  editor && { borderColor: colorFor(editor.userId), borderWidth: 1.5 },
                ]}
              >
                {editor ? (
                  <Text style={[styles.editing, { backgroundColor: colorFor(editor.userId) }]}>{editor.name.split(" ")[0]} is editing</Text>
                ) : null}
                <View {...grip(t.id).panHandlers} style={styles.grip} hitSlop={{ left: 8, right: 4 }} accessible accessibilityRole="adjustable" accessibilityLabel={`Move ${t.title}`}>
                  <Text style={styles.gripText}>⋮⋮</Text>
                </View>
                <SwipeRow
                  open={swiped === t.id}
                  enabled={online && !drag}
                  onOpen={() => setSwiped(t.id)}
                  onClose={() => setSwiped((s) => (s === t.id ? null : s))}
                  onDelete={() => removeItem(t)}
                  title={t.title}
                >
                  <Pressable
                    style={styles.rowMain}
                    onPress={() => (swiped ? setSwiped(null) : online && open(t.id))}
                    accessibilityRole="button"
                    accessibilityHint="Set its length and who runs it"
                    accessibilityActions={online ? [{ name: "delete", label: "Delete" }] : undefined}
                    onAccessibilityAction={(e) => e.nativeEvent.actionName === "delete" && removeItem(t)}
                  >
                    {/* Title, and who runs it underneath (two names, then "+N more"). */}
                    <View style={styles.cardText}>
                      <Text style={[styles.title, swiped === t.id && styles.titleDeleting]} numberOfLines={1}>
                        {t.title}
                      </Text>
                      {who.length ? (
                        <Text style={styles.meta} numberOfLines={1} accessibilityLabel={whoLabel(who)}>
                          <WhoText people={who.slice(0, 2)} />
                          {who.length > 2 ? <Text style={styles.more}> +{who.length - 2} more</Text> : null}
                        </Text>
                      ) : (
                        // Nobody yet: the two empty pills sit side by side under the title.
                        <View style={styles.pills}>
                          {t.durationMinutes === null ? <Text style={styles.missing}>+ length</Text> : null}
                          <Text style={styles.missing}>+ who</Text>
                        </View>
                      )}
                    </View>
                    {/* The length on the right. Hidden while swiped open, to make room for the bin. */}
                    {swiped === t.id ? null : t.durationMinutes === null ? (
                      who.length ? <Text style={styles.missing}>+ length</Text> : null
                    ) : (
                      <Text style={styles.length}>{formatDuration(t.durationMinutes)}</Text>
                    )}
                  </Pressable>
                </SwipeRow>
              </View>
            );
          })}

          {pending.map((p) => (
            <PendingRow key={p.key} item={p} onRetry={() => retry(p)} onDiscard={() => discard(p)} />
          ))}

          <GuestKey names={guestNames(view)} />
        </ScrollView>

        <View style={[styles.dock, keyboard ? { paddingBottom: keyboard + 8 } : null]} {...dockSwipe}>
          <View style={[styles.add, !online && { opacity: 0.5 }]}>
              <Text style={styles.plus}>+</Text>
              <TextInput
                ref={input}
                value={draft}
                onChangeText={onDraftChange}
                editable={online}
                placeholder={online ? "Add an item" : "Connect to add items"}
                placeholderTextColor="#6b7180"
                selectionColor={colors.accent}
                style={styles.addInput}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => {
                  const title = draft;
                  setDraft("");
                  addTitles([title]);
                  input.current?.focus();
                }}
                accessibilityLabel="Add an item"
                maxLength={120}
              />
              {draft ? null : <Text style={styles.addHint}>enter to add</Text>}
              {/* Inside the add box, so it rides up and down with it and the keyboard. */}
              <FirstItemHint show={online && !draft && tasks.length === 0 && pending.length === 0} />
          </View>
        </View>

        {/* Steps aside while typing, for more room; back when the keyboard closes. */}
        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }, keyboard ? { display: "none" } : null]}>
          {status ? <Text style={styles.status}>{status}</Text> : null}
          {inReview ? <ApprovalPanel data={data} onApproved={onUpdated} /> : null}
          {canSend ? (
            <Pressable
              onPress={() => (data.permissions.canSubmit ? setSending(true) : void publish())}
              disabled={!ready}
              accessibilityRole="button"
              accessibilityState={{ disabled: !ready }}
              style={({ pressed }) => [styles.send, !ready && styles.sendOff, pressed && ready && { opacity: 0.85 }]}
            >
              <Text style={[styles.sendText, !ready && { color: "#8d7bb0" }]}>{data.permissions.canSubmit ? "Send for approval" : "Publish"}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {panel ? (
        <View style={[styles.sidePanel, { paddingBottom: 0 }]}>
          <ItemSheet
            inline
            detail={data}
            task={openTask}
            people={people}
            alsoEditing={others.find((o) => o.taskId === openId)?.name.split(" ")[0] ?? null}
            onAddGuest={addGuest}
            onSave={saveItem}
            onDelete={() => change(() => api<EventDetail>(q(`${path}/tasks/${encodeURIComponent(openId!)}`), { method: "DELETE" }))}
            onClose={() => open(null)}
            scope={scope}
          />
        </View>
      ) : null}
      </View>

      {removing ? (
        <DeleteToast key={removing.id} title={removing.title} bottom={insets.bottom + 110} onUndo={undoRemove} onDone={() => commitRef.current()} />
      ) : null}
      <ItemSheet
        detail={data}
        task={panel ? null : openTask}
        people={people}
        alsoEditing={others.find((o) => o.taskId === openId)?.name.split(" ")[0] ?? null}
        onAddGuest={addGuest}
        onSave={saveItem}
        onDelete={() => change(() => api<EventDetail>(q(`${path}/tasks/${encodeURIComponent(openId!)}`), { method: "DELETE" }))}
        onClose={() => open(null)}
        scope={scope}
      />
      <DetailsSheet
        visible={details}
        data={data}
        onClose={() => setDetails(false)}
        onSave={(body) => change(() => api<EventDetail>(q(path), { method: "PATCH", body }))}
        onDelete={async () => {
          await api(path, { method: "DELETE" });
          for (const key of [`event:${eventId}`, `broadcasts:${eventId}`, `live:${eventId}`]) removeCache(key);
          setDetails(false);
          if (router.canGoBack()) router.back();
          else router.replace("/");
        }}
      />
      <SendSheet
        visible={sending}
        data={data}
        onClose={() => setSending(false)}
        onSend={(approverIds) => change(async () => (await toAll("/submit", { approverIds }), api<EventDetail>(path))).then(() => setSending(false))}
      />
    </View>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

const DELETE_WIDTH = 168;
const BIN = 56;

/**
 * Swipe left to reveal a bin on the far right. The row doesn't slide away: it makes room for the
 * bin and fades to half, so you can still read which item you're about to delete.
 */
function SwipeRow(props: { open: boolean; enabled: boolean; title: string; onOpen(): void; onClose(): void; onDelete(): void; children: React.ReactNode }) {
  // How far it's swiped (0 to DELETE_WIDTH). Drives the room for the bin and the fade.
  const pull = useRef(new Animated.Value(0)).current;
  const live = useRef(props);
  live.current = props;
  const settle = (to: number) => Animated.spring(pull, { toValue: to, useNativeDriver: false, bounciness: 0, speed: 20 }).start();
  useEffect(() => {
    settle(props.open ? DELETE_WIDTH : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);
  const pan = useRef(
    PanResponder.create({
      // Only clear sideways swipes, so scrolling the list still works.
      onMoveShouldSetPanResponder: (_e, g) => live.current.enabled && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => pull.setValue(Math.max(0, Math.min(DELETE_WIDTH + 16, -g.dx + (live.current.open ? DELETE_WIDTH : 0)))),
      onPanResponderRelease: (_e, g) => {
        const end = -g.dx + (live.current.open ? DELETE_WIDTH : 0);
        if (end > DELETE_WIDTH / 3) {
          // A tap of the motor: this is the step before deleting.
          if (!live.current.open && Platform.OS === "android") Vibration.vibrate(20);
          live.current.onOpen();
          settle(DELETE_WIDTH);
        } else {
          live.current.onClose();
          settle(0);
        }
      },
      onPanResponderTerminate: () => settle(live.current.open ? DELETE_WIDTH : 0),
    }),
  ).current;
  const fade = pull.interpolate({ inputRange: [0, DELETE_WIDTH], outputRange: [1, 0.5], extrapolate: "clamp" });
  return (
    <View style={styles.swipe} {...pan.panHandlers}>
      <Animated.View style={[styles.swipeFront, { marginRight: pull, opacity: fade }]}>{props.children}</Animated.View>
      <Animated.View style={[styles.binWrap, { width: pull }]}>
        <Pressable
          onPress={props.onDelete}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${props.title}`}
          style={styles.binRow}
          importantForAccessibility={props.open ? "yes" : "no-hide-descendants"}
        >
          {({ pressed }) => (
            <>
              <Shimmer active={props.open} />
              <View style={[styles.bin, pressed && { opacity: 0.85 }]}>
                <BinIcon />
              </View>
            </>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

/** "tap to delete", gently shimmering while the row is open. */
function Shimmer({ active }: { active: boolean }) {
  const glow = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, glow]);
  return (
    <Animated.Text style={[styles.tapToDelete, { opacity: glow }]} numberOfLines={1} accessibilityElementsHidden importantForAccessibility="no">
      tap to delete
    </Animated.Text>
  );
}

/** A recycle-bin icon, drawn: lid with handle, and a can with two ridges. */
function BinIcon({ color = "#fff" }: { color?: string }) {
  return (
    <View style={{ alignItems: "center" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: 8, height: 3, borderTopLeftRadius: 2, borderTopRightRadius: 2, borderWidth: 1.6, borderBottomWidth: 0, borderColor: color }} />
      <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: 14, height: 15, marginTop: 1.5, borderWidth: 1.6, borderTopWidth: 0, borderColor: color, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, flexDirection: "row", justifyContent: "center", gap: 3, paddingTop: 3 }}>
        <View style={{ width: 1.6, height: 8, backgroundColor: color, borderRadius: 1 }} />
        <View style={{ width: 1.6, height: 8, backgroundColor: color, borderRadius: 1 }} />
      </View>
    </View>
  );
}

/** "“Prayer” deleted · Undo 3", counting down, then the delete goes through. */
function DeleteToast({ title, bottom, onUndo, onDone }: { title: string; bottom: number; onUndo(): void; onDone(): void }) {
  const [left, setLeft] = useState(3);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (left <= 0) return void done.current();
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <View style={[styles.toast, { bottom }]} accessibilityLiveRegion="polite">
      <Text style={styles.toastText} numberOfLines={1}>
        <Text style={{ ...font("700") }}>“{title}”</Text>
        <Text style={{ opacity: 0.6 }}> deleted</Text>
      </Text>
      <Pressable onPress={onUndo} accessibilityRole="button" accessibilityLabel="Undo" style={({ pressed }) => [styles.undo, pressed && { opacity: 0.8 }]}>
        <Text style={styles.undoText}>Undo · {left}</Text>
      </Pressable>
    </View>
  );
}

/**
 * A little handwritten note on a brand-new program: "Type your first agenda", with a drawn
 * arrow curving down to the cursor. Fades out on the first letter, back if the box is
 * emptied, and gone for good once there's an item.
 */
function FirstItemHint({ show }: { show: boolean }) {
  const fade = useRef(new Animated.Value(show ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: show ? 1 : 0, duration: show ? 220 : 120, useNativeDriver: true }).start();
  }, [show, fade]);
  return (
    <Animated.View pointerEvents="none" style={[styles.hint, { opacity: fade }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.hintText}>Type your first agenda</Text>
      <View style={styles.hintArc} />
      <View style={styles.hintHead} />
    </Animated.View>
  );
}

interface Pending {
  key: string;
  title: string;
  failed: boolean;
}

/** New rows grow in and the add box glides down; a saved row swaps in quietly. */
const ARRIVE = LayoutAnimation.create(200, LayoutAnimation.Types.easeOut, LayoutAnimation.Properties.opacity);
const SWAP = LayoutAnimation.create(120, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity);
// Android's layout animations (needed on the old architecture; harmless on the new one).
UIManager.setLayoutAnimationEnabledExperimental?.(true);

/**
 * An item that's just been added: shown straight away. Its title slides up out of the add box
 * into place ("sent"), with a faint dot while it saves, or "Didn't save" with Retry.
 */
function PendingRow({ item, onRetry, onDiscard }: { item: Pending; onRetry(): void; onDiscard(): void }) {
  // From the docked add bar (just below the list) up into the row: the distance between their centres.
  const lift = useRef(new Animated.Value(ROW / 2 + 16 + 8 + 26)).current;
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    Animated.timing(lift, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [lift]);
  useEffect(() => {
    if (item.failed) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.35, duration: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, item.failed]);
  return (
    <View style={styles.row} accessibilityLiveRegion="polite">
      <View style={styles.grip}>
        <Text style={[styles.gripText, { opacity: 0.4 }]}>⋮⋮</Text>
      </View>
      <Animated.View style={[styles.rowMain, { transform: [{ translateY: lift }] }]}>
        <Text style={styles.title} numberOfLines={1} accessibilityLabel={`${item.title}, ${item.failed ? "didn't save" : "saving"}`}>
          {item.title}
        </Text>
        {item.failed ? (
          <View style={styles.metaWrap}>
            <Text style={styles.failed}>Didn't save</Text>
            <Pressable onPress={onRetry} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.retry}>Retry</Text>
            </Pressable>
            <Pressable onPress={onDiscard} accessibilityRole="button" accessibilityLabel={`Remove ${item.title}`} hitSlop={8}>
              <Text style={styles.discard}>✕</Text>
            </Pressable>
          </View>
        ) : (
          <Animated.View style={[styles.savingDot, { opacity: pulse }]} accessibilityElementsHidden importantForAccessibility="no" />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  round: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: "#0b0c10", alignItems: "center", justifyContent: "center" },
  glyph: { color: colors.text, fontSize: 30, lineHeight: 34, marginTop: -3, ...font("400") },
  headCentre: { flex: 1, minWidth: 0, alignItems: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, maxWidth: "100%" },
  name: { color: colors.text, fontSize: 20, lineHeight: 26, flexShrink: 1, ...font("700") },
  pillReview: { color: "#1a1300", backgroundColor: "#f5b301" },
  pill: { color: colors.muted, backgroundColor: colors.border, fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: "hidden", ...font("700") },
  when: { color: colors.muted, fontSize: 13, marginTop: 2, textAlign: "center", ...font("400") },
  avatars: { flexDirection: "row", paddingLeft: 6 },
  avatar: { width: 28, height: 28, borderRadius: 14, marginLeft: -6, borderWidth: 2, borderColor: "#000", alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 10, ...font("700") },
  error: { color: colors.danger, fontSize: 14, marginBottom: 8, ...font("500") },
  wideRow: { flex: 1, flexDirection: "row", gap: 20, paddingRight: 20 },
  sidePanel: { width: 420, paddingTop: 4 },
  rowOpen: { borderColor: colors.accent, borderWidth: 1.5, backgroundColor: "#22173a" },
  row: { height: CARD, marginBottom: GAP, flexDirection: "row", alignItems: "center", borderRadius: 14, backgroundColor: CARD_BG },
  rowDragging: { zIndex: 2, backgroundColor: "#221a33", shadowColor: "#000", shadowOpacity: 0.6, shadowRadius: 12, elevation: 6 },
  editing: { position: "absolute", top: -9, right: 12, zIndex: 3, color: "#fff", fontSize: 10, paddingHorizontal: 7, paddingVertical: 1, borderRadius: 8, overflow: "hidden", ...font("700") },
  grip: { width: 40, height: CARD, alignItems: "center", justifyContent: "center" },
  gripText: { color: "#4a4f5c", fontSize: 16, letterSpacing: -2, ...font("700") },
  rowMain: { flex: 1, minWidth: 0, height: CARD, flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 12 },
  cardText: { flex: 1, minWidth: 0, gap: 3 },
  title: { color: colors.text, fontSize: 16, ...font("600") },
  titleDeleting: { color: "#ff8a80" },
  length: { color: colors.muted, fontSize: 13, ...font("500") },
  more: { color: colors.muted, ...font("400") },
  metaWrap: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "58%" },
  meta: { color: colors.muted, fontSize: 13, flexShrink: 1, ...font("400") },
  swipe: { flex: 1, height: CARD, justifyContent: "center", overflow: "hidden" },
  swipeFront: { flex: 1 },
  binWrap: { position: "absolute", right: 0, top: 0, bottom: 0, overflow: "hidden", alignItems: "flex-end", justifyContent: "center" },
  // A softer red than the live "over time" red: clear without shouting.
  binRow: { width: DELETE_WIDTH, height: CARD, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10 },
  bin: { width: BIN, height: BIN, borderRadius: 12, backgroundColor: "#b5484a", alignItems: "center", justifyContent: "center" },
  tapToDelete: { color: "#ffb4ae", fontSize: 13, ...font("600") },
  toast: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingLeft: 16, paddingRight: 10, borderRadius: 16, backgroundColor: "#f4f5f7", elevation: 10, shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 16 },
  toastText: { flex: 1, color: "#0b0c10", fontSize: 15, ...font("500") },
  undo: { height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: "#0b0c10", justifyContent: "center" },
  undoText: { color: "#fff", fontSize: 14, ...font("700") },
  savingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#c48cff", marginRight: 6 },
  failed: { color: "#ff9b9b", fontSize: 12, ...font("600") },
  retry: { color: "#c48cff", fontSize: 13, ...font("700") },
  discard: { color: colors.muted, fontSize: 14, paddingHorizontal: 4, ...font("600") },
  missing: { color: "#c48cff", fontSize: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: "#4a3a6b", borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1, ...font("600") },
  dock: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: "#000", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#1c1d24" },
  add: { flexDirection: "row", alignItems: "center", gap: 10, height: 52, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  plus: { color: "#c48cff", fontSize: 22, ...font("600") },
  addInput: { flex: 1, color: colors.text, fontSize: 16, height: 52, ...font("500") },
  addHint: { color: colors.muted, fontSize: 12, ...font("400") },
  pills: { flexDirection: "row", gap: 6 },
  // Pinned to the add box (fixed offsets, not percentages): the arrow's tip lands just over the
  // cursor (12 padding + "+" + 10 gap from the box's left edge, 10 down from its top).
  hint: { position: "absolute", left: 34, bottom: 42, width: 260, height: 62, zIndex: 5 },
  hintText: { position: "absolute", left: 30, top: 0, color: "#c9b3ff", fontSize: 23, fontFamily: "Caveat_600SemiBold", transform: [{ rotate: "-3deg" }] },
  hintArc: { position: "absolute", left: 0, top: 15, width: 26, height: 45, borderLeftWidth: 1.8, borderTopWidth: 1.8, borderTopLeftRadius: 26, borderColor: "#c9b3ff" },
  hintHead: { position: "absolute", left: -3.6, top: 52, width: 9, height: 9, borderRightWidth: 1.8, borderBottomWidth: 1.8, borderColor: "#c9b3ff", transform: [{ rotate: "45deg" }] },
  footer: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#1c1d24", backgroundColor: "#000", gap: 8 },
  status: { color: colors.muted, fontSize: 12, textAlign: "center", ...font("500") },
  send: { height: 50, borderRadius: 25, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  sendOff: { backgroundColor: "#2a1d40" },
  sendText: { color: "#fff", fontSize: 16, ...font("700") },
});

/**
 * A day with several services: All (changes go to every service), then a chip per start time
 * (changes stay with that one). A dot marks a service that differs.
 */
function ServiceTabs({ group, eventId, timeZone, scopeAll }: { group: NonNullable<EventDetail["group"]>; eventId: string; timeZone: string; scopeAll: boolean }) {
  const open = (id: string, one: boolean) => router.replace({ pathname: "/events/[id]", params: one ? { id, for: "one" } : { id } });
  const first = group.services[0]!.eventId;
  return (
    <View style={tabStyles.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tabStyles.row}>
        <Pressable
          onPress={() => !scopeAll && open(group.services.some((s) => s.eventId === eventId) ? eventId : first, false)}
          accessibilityRole="tab"
          accessibilityState={{ selected: scopeAll }}
          style={[tabStyles.tab, scopeAll && tabStyles.tabOn]}
        >
          <Text style={[tabStyles.text, scopeAll && tabStyles.textOn]}>All {group.services.length}</Text>
        </Pressable>
        {group.services.map((s) => {
          const on = !scopeAll && s.eventId === eventId;
          return (
            <Pressable key={s.eventId} onPress={() => !on && open(s.eventId, true)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[tabStyles.tab, on && tabStyles.tabOn]}>
              <Text style={[tabStyles.text, on && tabStyles.textOn]}>{formatTime(s.startAt, timeZone)}</Text>
              {s.differs ? <View style={[tabStyles.dot, on && { backgroundColor: "#4c1d95" }]} accessibilityLabel="differs from the others" /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <Text style={tabStyles.hint}>{scopeAll ? "Changes go to every service. Tap a time to change just that one." : "Changes here are for this service only."}</Text>
    </View>
  );
}

const tabStyles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingBottom: 8, gap: 6 },
  row: { gap: 6 },
  tab: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: "#1c1d22" },
  tabOn: { backgroundColor: "#f2f4f8" },
  text: { color: "#c9cad1", fontSize: 14, ...font("600") },
  textOn: { color: "#0a0a0d" },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent },
  hint: { color: colors.muted, fontSize: 12, ...font("400") },
});
