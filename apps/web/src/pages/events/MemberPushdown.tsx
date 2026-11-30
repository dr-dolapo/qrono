import { useState } from "react";
import { ApiError, api, type EventDetail } from "../../api";
import { Pushdown, type PushdownMessage } from "../../components/Pushdown";
import type { FaceTask } from "../../faces";
import { useClock } from "../../useClock";
import type { LiveState } from "../../useLiveEvent";
import { Chat, useChat } from "../../components/Chat";

/**
 * The event page for team members taking part (not running it), once it's approved or live:
 * the pushdown with Me, All and Messages. Admins and Planners keep the full page.
 */
export function MemberPushdown({
  detail,
  live,
  broadcastVersion,
  onUpdated,
}: {
  detail: EventDetail;
  live: { state: LiveState | null; clockOffset: number };
  broadcastVersion: number;
  onUpdated(d: EventDetail): void;
}) {
  const { event, tasks, participants, me } = detail;
  const now = useClock().getTime() + live.clockOffset;
  const participant = me.participant;
  const declined = participant?.response === "declined";

  // The event chat. Unread: messages from others newer than my last look.
  const { chat, reload: reloadChat } = useChat(event.id, broadcastVersion);
  const [seenAt, setSeenAt] = useState("");

  const liveTasks = new Map((live.state?.tasks ?? []).map((t) => [t.id, t]));
  const names = new Map(participants.map((p) => [p.id, p.name]));
  const offApp = new Set(participants.filter((p) => p.kind === "guest").map((p) => p.id));
  const faceTasks: FaceTask[] = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    durationMinutes: t.durationMinutes ?? 0,
    plannedStartAt: t.startAt,
    status: liveTasks.get(t.id)?.status ?? (t.status as FaceTask["status"]),
    actualStartAt: liveTasks.get(t.id)?.actualStartAt ?? null,
  }));
  const mine = new Set(participant && !declined ? tasks.filter((t) => t.assigneeIds.includes(participant.id)).map((t) => t.id) : []);

  async function respond(response: "acknowledged" | "declined", reason?: string) {
    try {
      onUpdated(await api<EventDetail>(`/events/${event.id}/response`, { body: response === "declined" ? { response, reason } : { response } }));
    } catch (err) {
      throw new Error(err instanceof ApiError ? (err.fields.reason ?? err.message) : "Something went wrong. Please try again.");
    }
  }

  // Newest first, for "latest message" on Me and the unread dot.
  const list: PushdownMessage[] = chat.messages
    .filter((m) => !m.mine && !m.removed)
    .reverse()
    .map((m) => ({ id: m.id, sentBy: m.sender.name, sentAt: m.sentAt, body: m.body ?? "", unread: !!seenAt ? m.sentAt > seenAt : true }));

  return (
    <Pushdown
      now={now}
      timezone={event.timezone}
      input={{
        status: live.state?.event.status ?? event.status,
        startAt: event.startAt,
        currentTaskId: live.state?.currentTaskId ?? null,
        mine,
        warningMs: detail.team.liveWarningMinutes * 60_000,
        tasks: faceTasks,
      }}
      rows={tasks.map((t) => ({
        id: t.id,
        title: t.title,
        plannedStartAt: t.startAt,
        // A finished item shows how long it actually ran (moved on after 4 of 10 minutes → 4 min).
        durationMinutes: ranMinutes(liveTasks.get(t.id)) ?? t.durationMinutes ?? 0,
        people: t.assigneeIds.map((id) => (id === participant?.id ? { name: "You", offApp: false } : { name: names.get(id) ?? "Someone", offApp: offApp.has(id) })),
      }))}
      messages={list}
      chatPanel={<Chat eventId={event.id} chat={chat} timeZone={event.timezone} onChanged={reloadChat} />}
      onMessagesOpened={() => setSeenAt(new Date().toISOString())}
      back={{ to: "/admin", label: "Back to events" }}
      attendance={participant ? { declined, onDecline: (reason) => respond("declined", reason), onAttend: () => respond("acknowledged") } : null}
    >
    </Pushdown>
  );
}

function ranMinutes(t: { status: string; actualStartAt: string | null; actualEndAt: string | null } | undefined): number | null {
  if (!t || t.status !== "done" || !t.actualStartAt || !t.actualEndAt) return null;
  return Math.max(1, Math.round((Date.parse(t.actualEndAt) - Date.parse(t.actualStartAt)) / 60_000));
}
