import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import clsx from "clsx";
import { ApiError, api } from "../api";
import { formatTime } from "../time";
import { usePresence } from "./usePresence";

export interface ChatMessage {
  id: string;
  body: string | null;
  removed: boolean;
  sentAt: string;
  sender: { userId: string; name: string; role: "Admin" | "Planner" | null };
  mine: boolean;
}
export interface ChatData {
  canSend: boolean;
  canModerate: boolean;
  messages: ChatMessage[];
}

/** Reload signal: bump to refetch after a live message. */
export function useBroadcastSignal() {
  const [version, setVersion] = useState(0);
  return { version, bump: useCallback(() => setVersion((v) => v + 1), []) };
}

/** The event's group chat; `version` bumps when the live room says it changed. */
export function useChat(eventId: string, version: number) {
  const [chat, setChat] = useState<ChatData>({ canSend: false, canModerate: false, messages: [] });
  const reload = useCallback(() => {
    api<ChatData>(`/events/${eventId}/broadcasts`)
      .then(setChat)
      .catch(() => undefined);
  }, [eventId]);
  useEffect(() => {
    reload();
  }, [reload, version]);
  return { chat, reload };
}

/** The group chat: anyone on the team can post. Use ⋯ on a message to report, block or remove. */
export function Chat({ eventId, chat, timeZone, onChanged }: { eventId: string; chat: ChatData; timeZone: string; onChanged(): void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [chat.messages.length]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      await api(`/events/${eventId}/broadcasts`, { method: "POST", body: { body } });
      setText("");
      if (box.current) box.current.style.height = "";
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Message not sent. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="chat" aria-label="Event chat">
      {chat.messages.length === 0 ? (
        <p className="muted">{chat.canSend ? "Messages for everyone on the team show here." : "No messages."}</p>
      ) : (
        <ol className="chat-list">
          {chat.messages.map((m, i) => {
            const prev = chat.messages[i - 1];
            const showName = !m.mine && (!prev || prev.sender.userId !== m.sender.userId);
            return (
              <li key={m.id} className={clsx("chat-row", m.mine && "is-mine")}>
                {showName && (
                  <span className="chat-name">
                    {m.sender.name}
                    {m.sender.role && <span className="chat-role"> · {m.sender.role}</span>}
                  </span>
                )}
                <div className={clsx("chat-bubble", m.sender.role && !m.mine && "is-lead")}>
                  {m.removed ? <em className="muted">Message removed</em> : <span className="chat-body">{m.body}</span>}
                  <span className="chat-time">{formatTime(m.sentAt, timeZone)}</span>
                  {!m.removed && <MessageMenu eventId={eventId} message={m} canModerate={chat.canModerate} onChanged={onChanged} />}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div ref={end} />
      {chat.canSend && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={box}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              // Grow with the text, up to the max height in the styles.
              e.target.style.height = "auto";
              e.target.style.height = `${e.target.scrollHeight + 2}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Message everyone"
            aria-label="Message"
            maxLength={1000}
            rows={1}
          />
          <button type="submit" className="button button-primary button-auto" disabled={busy || !text.trim()}>
            Send
          </button>
        </form>
      )}
    </section>
  );
}

function MessageMenu({ eventId, message, canModerate, onChanged }: { eventId: string; message: ChatMessage; canModerate: boolean; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  const first = message.sender.name.split(" ")[0];
  const act = async (run: () => Promise<unknown>, done: string) => {
    setOpen(false);
    try {
      await run();
      toast.success(done);
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    }
  };
  const canRemove = message.mine || canModerate;
  const menu = usePresence(open);
  return (
    <span className="chat-menu">
      <button type="button" className="chat-menu-button" aria-label="Message options" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {menu.mounted && (
        <span className={clsx("chat-menu-list", menu.closing && "is-closing")} role="menu">
          {!message.mine && (
            <button
              type="button"
              role="menuitem"
              onClick={() =>
                window.confirm("Report this message? The team's Admins and Qrono will review it.") &&
                void act(() => api(`/events/${eventId}/broadcasts/${message.id}/report`, { method: "POST", body: {} }), "Reported. The team's Admins and Qrono have been told.")
              }
            >
              Report message
            </button>
          )}
          {!message.mine && (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() =>
                window.confirm(`Block ${first}? You won't see their messages in any event. They aren't told.`) &&
                void act(() => api("/me/blocks", { method: "POST", body: { userId: message.sender.userId } }), `${first} is blocked.`)
              }
            >
              Block {first}
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() =>
                window.confirm("Remove this message for everyone?") && void act(() => api(`/events/${eventId}/broadcasts/${message.id}`, { method: "DELETE" }), "Message removed.")
              }
            >
              Remove message
            </button>
          )}
        </span>
      )}
    </span>
  );
}
