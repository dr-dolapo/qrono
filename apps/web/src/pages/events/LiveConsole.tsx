import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type EventDetail } from "../../api";
import { Countdown } from "../../components/Countdown";
import { RollingText } from "../../components/RollingText";
import { Icon } from "../../components/Icon";
import { formatTime } from "../../time";
import { formatStartsIn, liveView, timerTone, type LiveState } from "../../useLiveEvent";

/** How long a run of +1 / +5 / +10 taps waits after the latest tap before it goes out. */
export const APPLY_AFTER_MS = 5_000;
/** How long "Undo" stays after Start next (the server allows a little longer, for slow connections). */
const UNDO_FOR_MS = 5_000;

/**
 * Taps that gather and go out together: each tap adds to the total and restarts a 5-second wait.
 * Until it runs out, Cancel takes the whole run back and nothing reaches anyone's screen.
 */
function useGatheredTaps(apply: (total: number) => Promise<void>) {
  const [steps, setSteps] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<number[]>([]);
  latest.current = steps;

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);

  const press = (n: number) => {
    setError(null);
    setDone(null);
    setSteps((s) => [...s, n]);
    clear();
    timer.current = setTimeout(async () => {
      const total = latest.current.reduce((a, b) => a + b, 0);
      setSteps([]);
      timer.current = null;
      setBusy(true);
      try {
        await apply(total);
        setDone(`${total} min`);
        setTimeout(() => setDone(null), 3_000);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't go through. Check the connection and try again.");
      } finally {
        setBusy(false);
      }
    }, APPLY_AFTER_MS);
  };
  const cancel = () => {
    clear();
    setSteps([]);
  };
  return { steps, total: steps.reduce((a, b) => a + b, 0), press, cancel, busy, error, done };
}

/**
 * "Add time" (or "Delay start"): the label shows, and its three buttons appear when you hover it
 * (or tab to it). While taps are gathering they stay out, with the running total, a ring counting
 * down the 5 seconds, and Cancel.
 */
function TapToAdd({
  label,
  amounts,
  gathered,
  what,
  doneText,
}: {
  label: string;
  amounts: number[];
  gathered: ReturnType<typeof useGatheredTaps>;
  what: string;
  doneText: (total: string) => string;
}) {
  const { steps, total, press, cancel, busy, error, done } = gathered;
  const open = steps.length > 0;
  return (
    <div className="lc-taps">
      <div className={clsx("lc-add", open && "is-open")}>
        <button type="button" className="lc-add-label" aria-expanded={open || undefined}>
          {label}
        </button>
        <div className="lc-add-steps" role="group" aria-label={label}>
          {amounts.map((n) => (
            <button key={n} type="button" className="lc-step" disabled={busy} onClick={() => press(n)}>
              +{n}
            </button>
          ))}
        </div>
      </div>
      {open && (
        <div className="lc-pending" role="status">
          {/* Restarts with every tap: the ring empties over the 5 seconds left. */}
          <svg key={steps.length} className="lc-ring" viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="15" />
            <circle cx="18" cy="18" r="15" className="lc-ring-left" />
          </svg>
          <span>
            <b>
              {what} {total} min
            </b>{" "}
            <span className="lc-pending-steps">({steps.map((s) => `+${s}`).join(" ")}) · goes out 5 s after your last tap</span>
          </span>
          <button type="button" className="lc-cancel" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
      {!open && done && (
        <p className="lc-done" role="status">
          <Icon name="check" size={14} /> {doneText(done)}
        </p>
      )}
      {!open && error && (
        <p className="lc-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The live controls on the event page (Admins and Planners), once the program is approved:
 * what's on now (or the countdown to the start) and what's next, side by side at 3 : 1.
 * Before the start: Delay start and Start event now. Live: Add time and Start next (with Undo).
 * Ending the event is kept well away from these: hold "End event early" under the agenda.
 * The full-screen live screen for the stage still opens from the icon at the top.
 */
export function LiveConsole({
  detail,
  state,
  setState,
  now,
}: {
  detail: EventDetail;
  state: LiveState | null;
  setState: (s: LiveState) => void;
  now: number;
}) {
  const eventId = detail.event.id;
  const tz = detail.event.timezone;
  const status = state?.event.status ?? detail.event.status;
  const startAt = state?.event.startAt ?? detail.event.startAt;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoUntil, setUndoUntil] = useState(0);

  const command = useCallback(
    async (action: "start" | "next" | "undo") => {
      setBusy(true);
      setError(null);
      try {
        setState(await api<LiveState>(`/events/${eventId}/live/${action}`, { method: "POST", body: {} }));
        setUndoUntil(action === "next" ? Date.now() + UNDO_FOR_MS : 0);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't go through. Check the connection.");
      } finally {
        setBusy(false);
      }
    },
    [eventId, setState],
  );

  const addTime = useGatheredTaps(async (minutes) => {
    await api(`/events/${eventId}/live/add-time`, { method: "POST", body: { minutes } });
  });
  const delay = useGatheredTaps(async (minutes) => {
    // From the planned start, or from now if it's already late (a new start can't be in the past).
    const from = Math.max(Date.parse(startAt), Math.ceil(Date.now() / 60_000) * 60_000);
    await api(`/events/${eventId}/delay`, { method: "POST", body: { startAt: new Date(from + minutes * 60_000).toISOString(), tell: true } });
  });

  if (status !== "approved" && status !== "live") return null;
  const view = state ? liveView(state, now) : null;
  const live = status === "live";
  const current = live ? view?.current ?? null : null;
  // Before the live room has answered, "Up first" comes from the agenda.
  const names = new Map(detail.participants.map((p) => [p.id, p.name]));
  const firstFromAgenda = detail.tasks[0]
    ? { title: detail.tasks[0].title, durationMinutes: detail.tasks[0].durationMinutes ?? 0, assignees: detail.tasks[0].assigneeIds.map((id) => names.get(id) ?? "Someone") }
    : null;
  const next = live ? (view?.next ?? null) : (state ? (state.tasks.find((t) => t.status === "upcoming") ?? null) : firstFromAgenda);
  const remaining = view?.remainingMs ?? null;
  // The agenda's row for this item changes colour with it (EventEditor uses the same timerTone).
  const tone = timerTone(remaining, detail.team.liveWarningMinutes);
  const overrun = tone === "over";
  const soon = tone === "soon";
  const startsIn = Date.parse(startAt) - now;
  const showUndo = live && undoUntil > now;

  return (
    <section className="lc" aria-label="Live controls">
      <div className={clsx("lc-now", live && "is-live", soon && "is-soon", overrun && "is-over")}>
        {live ? (
          current ? (
            <>
              <p className="lc-label">{overrun ? "Over time" : "On now"} · {current.title}</p>
              <p className="lc-time" aria-live="off">
                {overrun && "+"}
                <Countdown ms={remaining ?? 0} />
              </p>
              <TapToAdd label="Add time" amounts={[1, 5, 10]} gathered={addTime} what="Adding" doneText={(t) => `Added ${t} to ${current.title}`} />
            </>
          ) : (
            <>
              <p className="lc-label">Live</p>
              <p className="lc-time lc-time-message">All items are done</p>
            </>
          )
        ) : (
          <>
            <p className="lc-label">Starts at {formatTime(startAt, tz)}</p>
            <p className="lc-time" aria-live="off">
              {startsIn > 0 ? (startsIn >= 3_600_000 ? <span className="lc-time-long"><RollingText text={formatStartsIn(startsIn)} /></span> : <Countdown ms={startsIn} />) : (
                <span className="lc-time-long">Waiting to start{-startsIn >= 60_000 ? <> · <RollingText text={`${Math.floor(-startsIn / 60_000)} min late`} trend={1} /></> : ""}</span>
              )}
            </p>
            <TapToAdd label="Delay start" amounts={[5, 10, 15]} gathered={delay} what="Delaying the start by" doneText={(t) => `Start delayed by ${t}. Everyone on the program was told in the chat.`} />
          </>
        )}
      </div>

      <div className="lc-next">
        <p className="lc-label">{live ? "Up next" : "Up first"}</p>
        {next ? (
          <>
            <p className="lc-next-title">{next.title}</p>
            <p className="lc-next-sub">
              {next.assignees.length > 0 && (
                <>
                  {next.assignees.join(", ")}
                  <br />
                </>
              )}
              {next.durationMinutes} min
            </p>
          </>
        ) : (
          <p className="lc-next-sub">{live ? "Nothing after this." : "Nothing on the agenda yet."}</p>
        )}
        <span className="lc-grow" />
        {error && (
          <p className="lc-error" role="alert">
            {error}
          </p>
        )}
        {live ? (
          showUndo ? (
            <button type="button" className="lc-main lc-undo" disabled={busy} onClick={() => command("undo")}>
              <Icon name="undo" size={14} /> Undo
            </button>
          ) : (current || next) && (
            <button type="button" className="lc-main" disabled={busy} onClick={() => command("next")}>
              <Icon name="next" size={14} /> {next ? "Start next" : "Finish last item"}
            </button>
          )
        ) : (
          <button type="button" className="lc-main" disabled={busy} onClick={() => command("start")}>
            <Icon name="play" size={13} /> Start event now
          </button>
        )}
      </div>
    </section>
  );
}

/** How long "End event early" has to be held down. */
export const HOLD_TO_END_MS = 5_000;

/**
 * Under the agenda, "Ends 11:48 PM". For Admins and Planners running the event, hovering it (or
 * tabbing to it) turns it into "End event early", which only works if held for 5 seconds: the
 * button fills up as it's held, and letting go before then does nothing.
 */
export function HoldToEnd({ endsText, eventId, onEnded }: { endsText: string; eventId: string; onEnded: (s: LiveState) => void }) {
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);
  const start = () => {
    if (busy || timer.current) return;
    setError(null);
    setHolding(true);
    timer.current = setTimeout(async () => {
      timer.current = null;
      setHolding(false);
      setBusy(true);
      try {
        onEnded(await api<LiveState>(`/events/${eventId}/live/end`, { method: "POST", body: {} }));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Couldn't end the event. Check the connection.");
      } finally {
        setBusy(false);
      }
    }, HOLD_TO_END_MS);
  };
  return (
    <span className="hold-end-wrap">
      <button
        type="button"
        className={clsx("hold-end", holding && "is-holding")}
        disabled={busy}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            start();
          }
        }}
        onKeyUp={(e) => (e.key === " " || e.key === "Enter") && stop()}
        onBlur={stop}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={`${endsText}. End event early: press and hold for 5 seconds`}
      >
        <span className="hold-end-fill" aria-hidden="true" />
        <span className="hold-end-ends" aria-hidden="true">
          {endsText}
        </span>
        <span className="hold-end-action" aria-hidden="true">
          {busy ? "Ending…" : holding ? "Keep holding to end…" : "End event early"}
        </span>
      </button>
      <span className="visually-hidden" role="status">
        {holding ? "Keep holding to end the event" : ""}
      </span>
      {error && (
        <span className="lc-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
