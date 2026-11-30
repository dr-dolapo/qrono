import { useMemo, useState } from "react";
import { swipeDownToDismiss } from "../lib/keyboard";
import { Alert, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError } from "../lib/api";
import { formatTime } from "../lib/time";
import { colors, font } from "../theme";
import { blockPerson, removeMessage, reportMessage, type Chat, type ChatMessage } from "./api";

const MINE = "#5b1f9e";

/**
 * The event's group chat, like a messaging app: mine on the right, others on the left with their
 * name (and Admin / Planner). Hold a message for Report, Block, or Remove.
 */
export function ChatTab({ eventId, chat, tz, onChanged, onRetry }: { eventId: string; chat: Chat; tz: string; onChanged(): void; onRetry(id: string): void }) {
  const [held, setHeld] = useState<ChatMessage | null>(null);
  if (chat.messages.length === 0) {
    return (
      <View style={{ gap: 6, paddingTop: 4 }}>
        <Text style={styles.label}>Chat</Text>
        <Text style={styles.muted}>
          {chat.canSend ? "Messages for everyone on the team show here. Say hello, or let people know you're running late." : "No messages."}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <Text style={[styles.label, { marginBottom: 8 }]}>Chat</Text>
      {chat.messages.map((m, i) => {
        const prev = chat.messages[i - 1];
        const showName = !m.mine && (!prev || prev.sender.userId !== m.sender.userId || prev.removed);
        return (
          <View key={m.id} style={[styles.row, m.mine && styles.rowMine, showName && { marginTop: 8 }]}>
            {showName ? (
              <Text style={styles.name}>
                {m.sender.name}
                {m.sender.role ? <Text style={styles.role}> · {m.sender.role}</Text> : null}
              </Text>
            ) : null}
            <Pressable
              onPress={() => m.local === "failed" && onRetry(m.id)}
              onLongPress={() => !m.removed && !m.local && setHeld(m)}
              delayLongPress={350}
              accessibilityRole="text"
              accessibilityLabel={`${m.mine ? "You" : m.sender.name}: ${m.removed ? "message removed" : m.body}, ${formatTime(m.sentAt, tz)}`}
              accessibilityHint={m.removed ? undefined : "Hold for options"}
              accessibilityActions={m.removed ? undefined : [{ name: "longpress", label: "Options" }]}
              onAccessibilityAction={() => !m.removed && setHeld(m)}
              style={({ pressed }) => [styles.bubble, m.mine ? styles.bubbleMine : styles.bubbleOther, m.local === "failed" && styles.bubbleFailed, m.sender.role && !m.mine && styles.bubbleLead, pressed && { opacity: 0.85 }]}
            >
              {m.removed ? <Text style={styles.removed}>Message removed</Text> : <Text style={styles.body}>{m.body}</Text>}
              {m.local === "failed" ? (
                <Text style={styles.failed}>Not sent · tap to retry</Text>
              ) : (
                <Text style={[styles.time, m.mine && { color: "rgba(255,255,255,0.7)" }, m.local && { opacity: 0.6 }]}>{m.local ? "Sending…" : formatTime(m.sentAt, tz)}</Text>
              )}
            </Pressable>
          </View>
        );
      })}
      <MessageActions eventId={eventId} message={held} canModerate={chat.canModerate} onClose={() => setHeld(null)} onChanged={onChanged} />
    </View>
  );
}

/** The bar for writing a message: shown above the tab switcher while the chat is open. */
export function Composer({ bottom, onSend }: { bottom: number; onSend(body: string): void }) {
  // Swipe down on the composer to put the keyboard away.
  const swipe = useMemo(swipeDownToDismiss, []);
  const [text, setText] = useState("");
  // The message shows in the chat at once; the box clears for the next one.
  function send() {
    const body = text.trim();
    if (!body) return;
    setText("");
    onSend(body);
  }
  return (
    <View style={[styles.composer, { bottom }]} {...swipe}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="Message everyone"
        placeholderTextColor="#6b7180"
        selectionColor={colors.accent}
        style={styles.input}
        multiline
        maxLength={1000}
        accessibilityLabel="Message"
      />
      <Pressable
        onPress={send}
        disabled={!text.trim()}
        accessibilityRole="button"
        accessibilityLabel="Send"
        style={({ pressed }) => [styles.send, !text.trim() && { opacity: 0.4 }, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.sendText}>↑</Text>
      </Pressable>
    </View>
  );
}

function MessageActions({ eventId, message, canModerate, onClose, onChanged }: { eventId: string; message: ChatMessage | null; canModerate: boolean; onClose(): void; onChanged(): void }) {
  const insets = useSafeAreaInsets();
  if (!message) return null;
  const first = message.sender.name.split(" ")[0];
  const fail = (err: unknown) => Alert.alert("That didn't work", err instanceof ApiError ? err.message : "Check your connection and try again.");
  const options: { label: string; danger?: boolean; run(): void }[] = [];
  if (!message.mine) {
    options.push({
      label: "Report message",
      run: () =>
        Alert.alert("Report this message?", "The team's Admins and Qrono will review it.", [
          { text: "Cancel", style: "cancel" },
          {
            text: "Report",
            style: "destructive",
            onPress: () =>
              void reportMessage(eventId, message.id)
                .then(() => Alert.alert("Reported", "Thanks. The team's Admins and Qrono have been told."))
                .catch(fail),
          },
        ]),
    });
    options.push({
      label: `Block ${first}`,
      danger: true,
      run: () =>
        Alert.alert(`Block ${first}?`, `You won't see ${first}'s messages in any event. They aren't told. You can unblock them in Profile.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Block", style: "destructive", onPress: () => void blockPerson(message.sender.userId).then(onChanged).catch(fail) },
        ]),
    });
  }
  if (message.mine || canModerate) {
    options.push({
      label: "Remove message",
      danger: true,
      run: () =>
        Alert.alert("Remove this message?", message.mine ? "It shows as “Message removed” for everyone." : `${first}'s message shows as “Message removed” for everyone.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void removeMessage(eventId, message.id).then(onChanged).catch(fail) },
        ]),
    });
  }
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <Text style={styles.quote} numberOfLines={3}>
            {message.mine ? "You" : message.sender.name}: {message.body}
          </Text>
          {options.map((o) => (
            <Pressable
              key={o.label}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                o.run();
              }}
              style={({ pressed }) => [styles.option, pressed && { backgroundColor: "#26272e" }]}
            >
              <Text style={[styles.optionText, o.danger && { color: "#ff9b9b" }]}>{o.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.option, pressed && { backgroundColor: "#26272e" }]}>
            <Text style={[styles.optionText, { color: colors.muted }]}>Cancel</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.muted, fontSize: 12, letterSpacing: 0.9, textTransform: "uppercase", ...font("700") },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20, ...font("400") },
  row: { alignItems: "flex-start", gap: 3 },
  rowMine: { alignItems: "flex-end" },
  name: { color: colors.muted, fontSize: 12, marginLeft: 12, ...font("600") },
  role: { color: "#c48cff", ...font("700") },
  bubble: { maxWidth: "82%", paddingHorizontal: 14, paddingTop: 9, paddingBottom: 7, borderRadius: 18, gap: 2 },
  bubbleMine: { backgroundColor: MINE, borderBottomRightRadius: 6 },
  bubbleOther: { backgroundColor: "#1b1c22", borderBottomLeftRadius: 6 },
  bubbleFailed: { opacity: 0.7, borderWidth: 1, borderColor: "#ff8a80" },
  failed: { color: "#ffd0cc", fontSize: 11, alignSelf: "flex-end", ...font("600") },
  bubbleLead: { borderWidth: 1, borderColor: "#4a3a6b" },
  body: { color: colors.text, fontSize: 16, lineHeight: 22, ...font("400") },
  removed: { color: colors.muted, fontSize: 15, fontStyle: "italic", ...font("400") },
  time: { color: colors.muted, fontSize: 11, alignSelf: "flex-end", ...font("500") },
  composer: { position: "absolute", left: 12, right: 12, flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 6, paddingLeft: 14, borderRadius: 24, backgroundColor: "#1b1c22", borderWidth: 1, borderColor: "#2f3240" },
  input: { flex: 1, color: colors.text, fontSize: 16, maxHeight: 110, paddingVertical: 8, ...font("400") },
  send: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  sendText: { color: "#fff", fontSize: 20, ...font("800") },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#101116", borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderColor: "#2f3240", paddingTop: 14 },
  quote: { color: colors.muted, fontSize: 14, paddingHorizontal: 20, paddingBottom: 10, ...font("400") },
  option: { minHeight: 52, justifyContent: "center", paddingHorizontal: 20 },
  optionText: { color: colors.text, fontSize: 16, ...font("600") },
});
