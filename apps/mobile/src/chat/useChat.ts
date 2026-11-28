import { useCallback, useEffect, useState } from "react";
import { Vibration } from "react-native";
import { readCache, writeCache } from "../lib/cache";
import { loadChat, sendChat, type Chat } from "./api";

/**
 * The event's group chat: the saved copy first (readable offline), refreshed when the live room
 * says the chat changed. `seenAt` is kept per event so the unread dot survives reopening.
 */
export function useChat(eventId: string) {
  const key = `chat:${eventId}`;
  const seenKey = `chat-seen:${eventId}`;
  const [chat, setChat] = useState<Chat>(() => readCache<Chat>(key)?.value ?? { canSend: false, canModerate: false, messages: [] });
  const [seenAt, setSeenAtState] = useState<string>(() => readCache<string>(seenKey)?.value ?? "");

  const reload = useCallback(async () => {
    try {
      const next = await loadChat(eventId);
      writeCache(key, next);
      setChat(next);
    } catch {
      /* offline: the saved chat stays */
    }
  }, [eventId, key]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** A message from an Admin or Planner arrived for me over the live connection. */
  const incoming = useCallback(() => {
    Vibration.vibrate([0, 300]);
    void reload();
  }, [reload]);

  const send = useCallback(
    async (body: string) => {
      await sendChat(eventId, body);
      await reload();
    },
    [eventId, reload],
  );

  const markSeen = useCallback(() => {
    const now = new Date().toISOString();
    writeCache(seenKey, now);
    setSeenAtState(now);
  }, [seenKey]);

  const unread = chat.messages.some((m) => !m.mine && !m.removed && m.sentAt > seenAt);
  return { chat, reload, incoming, send, unread, markSeen };
}
