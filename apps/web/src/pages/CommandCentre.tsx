import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, api, type EventDetail } from "../api";
import { useClock } from "../useClock";
import { formatStartsIn, liveView, useLiveEvent, type LiveState } from "../useLiveEvent";
import { formatTime } from "../time";
import { Logo } from "../components/Logo";
import { Countdown } from "../components/Countdown";
import clsx from "clsx";
import { Checkbox } from "../components/Checkbox";

/**
 * The command centre: run full screen on a laptop connected to the HDMI
 * screen facing the stage and backstage (PRD §1.1). The audience may glimpse
 * it, so it shows the run of show only — never private notes.
 *
 * Keyboard: → or PageDown moves to the next task (works with presenter clickers).
 */
export function CommandCentre() {
  const { eventId = "" } = useParams();
  const [denied, setDenied] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const { connection, state, setState, clockOffset } = useLiveEvent(eventId, checked && !denied);
  const tick = useClock();
  const now = tick.getTime() + clockOffset;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  // The team's live-screen settings: when the countdown turns amber, and whether names show.
  const [display, setDisplay] = useState({ warningMs: 60_000, showNames: true });

  // Only Admins and Planners run the event.
  useEffect(() => {
    api<EventDetail>(`/events/${eventId}`)
      .then((d) => {
        setDisplay({ warningMs: d.team.liveWarningMinutes * 60_000, showNames: d.team.liveShowNames });
        if (!d.permissions.canManage) setDenied("Only Admins and Planners can open the command centre.");
        else if (d.event.status === "draft" || d.event.status === "review") setDenied("This event isn't approved yet.");
      })
      .catch((err) => setDenied(err instanceof ApiError ? err.message : "Couldn't open this event."))
      .finally(() => setChecked(true));
  }, [eventId]);

  const command = useCallback(
    async (action: "start" | "next" | "end") => {
      setBusy(true);
      setError(null);
      try {
        const next = await api<LiveState>(`/events/${eventId}/live/${action}`, { method: "POST", body: {} });
        setState(next);
        setConfirmEnd(false);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't go through. Check the connection.");
      } finally {
        setBusy(false);
      }
    },
    [eventId, setState],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "ArrowRight" || e.key === "PageDown") && state?.event.status === "live" && !busy) {
        e.preventDefault();
        void command("next");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [command, state?.event.status, busy]);

  if (denied) {
    return (
      <main className="command command-message">
        <p className="brand"><Logo size={24} /></p>
        <p>{denied}</p>
        <Link to={`/admin/events/${eventId}`}>Back to the event</Link>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="command command-message" aria-busy="true">
        <p className="brand"><Logo size={24} /></p>
        <p className="muted">Connecting…</p>
      </main>
    );
  }

  const { event } = state;
  const tz = event.timezone;
  const view = liveView(state, now);
  const overrun = view.remainingMs !== null && view.remainingMs < 0;
  const startsIn = Date.parse(event.startAt) - now;
  const isLastTask = event.status === "live" && view.current && !view.next;

  return (
    <main className={clsx("command", overrun && "command-overrun")}>
      <header className="command-bar">
        <span className="brand">
          <Logo size={24} mood={event.status === "past" ? "asleep" : overrun ? "wide" : "idle"} />
        </span>
        <span className="command-event">{event.name}</span>
        <span className={`status status-${connection}`}>{connection === "connected" ? "Connected" : connection === "connecting" ? "Connecting" : "Reconnecting…"}</span>
        <span className="command-bar-spacer" />
        <span className="command-time" aria-label="Current time">
          {new Date(now).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", second: "2-digit" })}
        </span>
        <button type="button" className="command-small" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}>
          Full screen
        </button>
        <Link className="command-small" to={`/admin/events/${eventId}`}>
          Exit
        </Link>
      </header>

      {/* The countdown fills the screen: to the start, then what's left of the item on now. */}
      <section
        className={clsx("command-hero", event.status === "live" && view.current && (overrun ? "over" : view.remainingMs! < display.warningMs && "soon"))}
        aria-live="off"
        aria-label={event.status === "approved" ? `Starts at ${formatTime(event.startAt, tz)}` : overrun ? "Over time" : "Time left"}
      >
        {event.status === "approved" ? (
          startsIn >= 3_600_000 ? (
            <strong className="command-hero-time is-long">{formatStartsIn(startsIn)}</strong>
          ) : startsIn > 0 ? (
            <strong className="command-hero-time"><Countdown ms={startsIn} /></strong>
          ) : (
            <strong className="command-hero-time is-long">
              Waiting to start{-startsIn >= 60_000 ? ` · ${Math.floor(-startsIn / 60_000)} min late` : ""}
            </strong>
          )
        ) : event.status === "live" && view.current ? (
          <strong className={clsx("command-hero-time", Math.abs(view.remainingMs!) >= 3_600_000 ? "is-hours" : overrun && "is-plus")}>
            {overrun && "+"}
            <Countdown ms={view.remainingMs!} />
          </strong>
        ) : (
          <strong className="command-hero-time is-message">{event.status === "past" ? "The event has ended" : "All items are done"}</strong>
        )}
      </section>

      <footer className="command-foot">
        <div className="command-controls">
        {error && <p className="command-error" role="alert">{error}</p>}
        {confirmEnd ? (
          <div className="command-confirm" role="alertdialog" aria-label="End the event?">
            <span>End the event now? Tasks that haven't run will be marked skipped, and guests' links will stop working.</span>
            <button type="button" className="button button-danger button-auto" disabled={busy} onClick={() => command("end")}>
              End event
            </button>
            <button type="button" className="button button-auto" onClick={() => setConfirmEnd(false)}>
              Keep going
            </button>
          </div>
        ) : (
          <>
            {event.status === "approved" && (
              <button type="button" className="button button-primary button-auto command-main" disabled={busy} onClick={() => command("start")}>
                Start event now
              </button>
            )}
            {event.status === "approved" && <DelayStart eventId={eventId} startAt={event.startAt} timeZone={tz} now={now} />}
            {event.status === "live" && (view.current || view.next) && (
              <button type="button" className="button button-primary button-auto command-main" disabled={busy} onClick={() => command("next")}>
                {isLastTask ? "Finish last task" : "Next task →"}
              </button>
            )}
            {(event.status === "live" || event.status === "approved") && (
              <button type="button" className="button button-auto" disabled={busy} onClick={() => setConfirmEnd(true)}>
                End event
              </button>
            )}
            {event.status === "live" && (
              <span className="muted command-mode">{event.progressionMode === "auto" ? "Moves on automatically when time is up" : "You move to the next task"}</span>
            )}
          </>
        )}
        </div>

        <div className="command-cards">
          {event.status === "live" && view.current && (
            <div className={clsx("command-card", overrun && "is-overrun")}>
              <h2>Now</h2>
              <p className="command-card-title">{view.current.title}</p>
              {display.showNames && view.current.assignees.length > 0 && <p className="command-people">{view.current.assignees.join(" · ")}</p>}
              <div className="command-progress" aria-hidden="true" key={view.current.id}>
                <div style={{ width: `${Math.round(view.progress * 100)}%` }} />
              </div>
            </div>
          )}
          {(event.status === "approved" || event.status === "live") && view.next && (
            <div className="command-card">
              <h2>Up next</h2>
              <p className="command-card-title">{view.next.title}</p>
              {display.showNames && view.next.assignees.length > 0 && <p className="command-people">{view.next.assignees.join(" · ")}</p>}
              {event.status === "live" && view.nextExpectedAt && <p className="command-card-when">around {formatTime(new Date(view.nextExpectedAt).toISOString(), tz)}</p>}
            </div>
          )}
        </div>
      </footer>
    </main>
  );
}

/** Delay the start: the whole program moves; optionally a chat message tells everyone (no email). */
function DelayStart({ eventId, startAt, timeZone, now }: { eventId: string; startAt: string; timeZone: string; now: number }) {
  const start = Date.parse(startAt);
  const options = [5, 10, 15, 20, 30, 45, 60, 90, 120].filter((m) => start + m * 60_000 > now);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [tell, setTell] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = minutes !== null && options.includes(minutes) ? minutes : (options[0] ?? null);
  if (chosen === null) return null;
  const at = new Date(start + chosen * 60_000).toISOString();
  return (
    <div className="command-delay">
      <label>
        <span className="visually-hidden">New start time</span>
        <select value={chosen} onChange={(e) => setMinutes(Number(e.target.value))} disabled={busy}>
          {options.map((m) => (
            <option key={m} value={m}>
              {formatTime(new Date(start + m * 60_000).toISOString(), timeZone)} ({m} min later)
            </option>
          ))}
        </select>
      </label>
      <label className="command-delay-tell">
        <Checkbox checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell everyone
      </label>
      <button
        type="button"
        className="button button-auto"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api(`/events/${eventId}/delay`, { method: "POST", body: { startAt: at, tell } });
            setMinutes(null);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : "Couldn't delay the start.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Delay start
      </button>
      {error && <span className="command-error" role="alert">{error}</span>}
    </div>
  );
}
