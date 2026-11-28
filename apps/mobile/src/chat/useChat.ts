import { useCallback, useEffect, useState } from "react";
import { Vibration } from "react-native";
import { readCache, writeCache } from "../lib/cache";
import { loadChat, sendChat, type Chat, type ChatMessage } from "./api";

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

  // Sent messages show straight away (like any messaging app) and are swapped for the saved copy
  // when the server has it. One that doesn't get through stays, marked, with Retry.
  const [outbox, setOutbox] = useState<ChatMessage[]>([]);
  const deliver = useCallback(
    async (msg: ChatMessage) => {
      try {
        await sendChat(eventId, msg.body ?? "");
        const next = await loadChat(eventId);
        writeCache(key, next);
        setChat(next);
        setOutbox((o) => o.filter((m) => m.id !== msg.id));
      } catch {
        setOutbox((o) => o.map((m) => (m.id === msg.id ? { ...m, local: "failed" } : m)));
      }
    },
    [eventId, key],
  );
  const send = useCallback(
    (body: string) => {
      const msg: ChatMessage = {
        id: `local-${Date.now()}`,
        body,
        removed: false,
        sentAt: new Date().toISOString(),
        sender: { userId: "me", name: "You", role: null },
        mine: true,
        local: "sending",
      };
      setOutbox((o) => [...o, msg]);
      void deliver(msg);
    },
    [deliver],
  );
  const retry = useCallback(
    (id: string) => {
      const msg = outbox.find((m) => m.id === id);
      if (!msg) return;
      setOutbox((o) => o.map((m) => (m.id === id ? { ...m, local: "sending" } : m)));
      void deliver({ ...msg, local: "sending" });
    },
    [outbox, deliver],
  );

  const markSeen = useCallback(() => {
    const now = new Date().toISOString();
    writeCache(seenKey, now);
    setSeenAtState(now);
  }, [seenKey]);

  const unread = chat.messages.some((m) => !m.mine && !m.removed && m.sentAt > seenAt);
  const shown = outbox.length ? { ...chat, messages: [...chat.messages, ...outbox] } : chat;
  return { chat: shown, reload, incoming, send, retry, unread, markSeen };
}
