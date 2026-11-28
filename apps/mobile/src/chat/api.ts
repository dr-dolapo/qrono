import { api } from "../lib/api";

export interface ChatMessage {
  id: string;
  /** Null once removed. */
  body: string | null;
  removed: boolean;
  sentAt: string;
  sender: { userId: string; name: string; role: "Admin" | "Planner" | null };
  mine: boolean;
  /** Mine, still on its way to the server ("sending"), or it didn't get there ("failed"). */
  local?: "sending" | "failed";
}

export interface Chat {
  canSend: boolean;
  /** Team Admins can remove anyone's message. */
  canModerate: boolean;
  messages: ChatMessage[];
}

const base = (eventId: string) => `/events/${encodeURIComponent(eventId)}/broadcasts`;

export const loadChat = (eventId: string) => api<Chat>(base(eventId));
export const sendChat = (eventId: string, body: string) => api(base(eventId), { body: { body } });
export const removeMessage = (eventId: string, id: string) => api(`${base(eventId)}/${encodeURIComponent(id)}`, { method: "DELETE" });
export const reportMessage = (eventId: string, id: string, reason?: string) => api(`${base(eventId)}/${encodeURIComponent(id)}/report`, { body: reason ? { reason } : {} });
export const blockPerson = (userId: string) => api("/me/blocks", { body: { userId } });
export const unblockPerson = (userId: string) => api(`/me/blocks/${encodeURIComponent(userId)}`, { method: "DELETE" });
export const loadBlocked = () => api<{ blocked: { userId: string; name: string }[] }>("/me/blocks");
