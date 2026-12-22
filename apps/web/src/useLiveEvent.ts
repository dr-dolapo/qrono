import { useCallback, useEffect, useRef, useState } from "react";

export type LiveConnection = "connecting" | "connected" | "reconnecting";

export interface LiveTask {
  id: string;
  title: string;
  durationMinutes: number;
  plannedStartAt: string;
  status: "upcoming" | "in_progress" | "done" | "skipped";
  actualStartAt: string | null;
  actualEndAt: string | null;
  assignees: string[];
}

export interface LiveState {
  type: "state";
  serverTime: string;
  event: {
    id: string;
    name: string;
    status: "draft" | "review" | "approved" | "live" | "past";
    startAt: string;
    endAt: string;
    timezone: string;
    progressionMode: "auto" | "manual";
    endedEarlyAt: string | null;
  };
  currentTaskId: string | null;
  tasks: LiveTask[];
}

/**
 * Connects to the event's live room over WebSocket, keeps the latest state,
 * and reconnects automatically (venue Wi-Fi drops; screens must recover on
 * their own). `clockOffset` corrects for the viewer's clock being wrong.
 */
export type LiveMessage =
  | { type: "broadcast"; broadcast: { id: string; body: string; sentBy: string; sentAt: string; realert: boolean } }
  | { type: "broadcasts-changed" }
  /** The plan changed (by: who changed it, on drafts). */
  | { type: "plan-changed"; by?: { userId: string | null; name: string | null } }
  /** Drafts: the Admins and Planners with it open, and the item each has open. */
  | { type: "presence"; editors: { userId: string; name: string; taskId: string | null }[] };

export function useLiveEvent(eventId: string | undefined, enabled = true, onMessage?: (msg: LiveMessage) => void) {
  const [connection, setConnection] = useState<LiveConnection>("connecting");
  const [state, setState] = useState<LiveState | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  useEffect(() => {
    if (!eventId || !enabled) return;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;
    let stopped = false;

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${protocol}://${window.location.host}/api/events/${encodeURIComponent(eventId)}/live`);
      socketRef.current = socket;
      socket.onopen = () => {
        attempts = 0;
        setConnection("connected");
        clearInterval(pingTimer);
        // Keep idle connections from being dropped by proxies.
        pingTimer = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), 25_000);
      };
      socket.onmessage = (e) => {
        if (typeof e.data !== "string" || e.data === "pong") return;
        try {
          const msg = JSON.parse(e.data) as LiveState | LiveMessage;
          if (msg.type === "state") {
            setState(msg);
            setClockOffset(Date.parse(msg.serverTime) - Date.now());
          } else {
            onMessageRef.current?.(msg);
          }
        } catch {
          /* ignore */
        }
      };
      socket.onclose = () => {
        clearInterval(pingTimer);
        if (stopped) return;
        setConnection("reconnecting");
        retryTimer = setTimeout(connect, Math.min(30_000, 1_000 * 2 ** attempts++));
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      socketRef.current?.close();
    };
  }, [eventId, enabled]);

  /** Tells the others which item you have open (null: none), for "Ada is editing" markers. */
  const sendEditing = useCallback((taskId: string | null) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "editing", taskId }));
  }, []);

  return { connection, state, setState, clockOffset, sendEditing };
}

/** Derived view of the live agenda at a moment in time. */
export function liveView(state: LiveState, nowMs: number) {
  const current = state.tasks.find((t) => t.id === state.currentTaskId) ?? null;
  const upcoming = state.tasks.filter((t) => t.status === "upcoming");
  const next = upcoming[0] ?? null;
  let remainingMs: number | null = null;
  let progress = 0;
  if (current?.actualStartAt) {
    const total = current.durationMinutes * 60_000;
    const elapsed = nowMs - Date.parse(current.actualStartAt);
    remainingMs = total - elapsed;
    progress = Math.min(1, Math.max(0, elapsed / total));
  }
  // When the next task is expected to start: now + whatever is left of the current one.
  const nextExpectedAt = next ? nowMs + Math.max(0, remainingMs ?? 0) : null;
  return { current, next, later: upcoming.slice(1, 4), remainingMs, progress, nextExpectedAt };
}

/**
 * When each item actually started (done, on now) or is now expected to (upcoming), worked out
 * from what is happening rather than the plan: the item on now ends at its start plus its
 * length (with any time added), or now if it has run over, and the rest follow back to back.
 */
export function liveSchedule(state: LiveState, nowMs: number): { times: Map<string, { startAt: string; endAt: string }>; endsAt: string | null } {
  const times = new Map<string, { startAt: string; endAt: string }>();
  const iso = (ms: number) => new Date(ms).toISOString();
  // Upcoming items can't start before the last thing that happened, or before now.
  let next = nowMs;
  for (const t of state.tasks) if (t.actualStartAt) next = Math.max(next, Date.parse(t.actualEndAt ?? t.actualStartAt));
  // Where the item before ended: a skipped item sits there, taking no time.
  let prevEnd = state.tasks[0]?.actualStartAt ? Date.parse(state.tasks[0].actualStartAt) : next;
  for (const t of state.tasks) {
    const length = t.durationMinutes * 60_000;
    let start: number;
    let end: number;
    if (t.status === "done" && t.actualStartAt) {
      start = Date.parse(t.actualStartAt);
      end = t.actualEndAt ? Date.parse(t.actualEndAt) : start + length;
    } else if (t.status === "in_progress" && t.actualStartAt) {
      start = Date.parse(t.actualStartAt);
      end = Math.max(nowMs, start + length);
      next = Math.max(next, end);
    } else if (t.status === "skipped" || t.status === "done") {
      start = end = t.actualEndAt ? Date.parse(t.actualEndAt) : prevEnd;
    } else {
      start = next;
      end = next = next + length;
    }
    times.set(t.id, { startAt: iso(start), endAt: iso(end) });
    prevEnd = end;
  }
  const last = state.tasks.at(-1);
  return { times, endsAt: last ? times.get(last.id)!.endAt : null };
}

/** The timer's colour: amber inside the team's warning time, red once over. */
export function timerTone(remainingMs: number | null, warningMinutes: number): "soon" | "over" | null {
  if (remainingMs === null) return null;
  if (remainingMs < 0) return "over";
  return remainingMs < warningMinutes * 60_000 ? "soon" : null;
}

/** 754_000 → "12:34"; negative values are formatted without a sign. */
export function formatCountdown(ms: number): string {
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Time until the start, readable at any distance: "3 days", "5 h 20 min", or "12:34". */
export function formatStartsIn(ms: number): string {
  const hours = ms / 3_600_000;
  if (hours >= 48) return `${Math.floor(hours / 24)} days`;
  if (hours >= 1) {
    const h = Math.floor(hours);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  return formatCountdown(ms);
}
