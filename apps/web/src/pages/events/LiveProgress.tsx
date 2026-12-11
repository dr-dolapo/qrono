import type { CSSProperties } from "react";
import type { LiveState } from "../../useLiveEvent";
import { formatTime } from "../../time";

/**
 * The progress dots in the LIVE banner: a square box for the start (with the actual start time),
 * a dot for each item, and a square box for the end (with when it should end now).
 * Finished dots and the line are a faded solid colour; the line ends at the item on now, so it
 * shows where we are. Item names only appear when a dot is hovered or focused.
 */
export function LiveProgress({ state, now, timeZone, wrap = false }: { state: LiveState; now: number; timeZone: string; wrap?: boolean }) {
  const { tasks } = state;
  const current = tasks.find((t) => t.id === state.currentTaskId) ?? null;
  const nowIndex = current ? tasks.indexOf(current) : -1;
  const finished = (s: string) => s === "done" || s === "skipped";

  const startedAt = tasks.find((t) => t.actualStartAt)?.actualStartAt ?? state.event.startAt;
  const plannedEnd = Date.parse(state.event.endAt);
  const expectedEnd = expectedEndMs(state, now);
  const minutesLate = Math.round((expectedEnd - plannedEnd) / 60_000);
  const over = current?.actualStartAt
    ? now - Date.parse(current.actualStartAt) > current.durationMinutes * 60_000
    : false;

  // The line runs from the start box up to the item on now (or the last finished item).
  const dots = tasks.length + 2;
  // "That's a wrap": every dot lit, one after another, and the line runs into the end box.
  const reach = wrap ? dots - 1 : nowIndex >= 0 ? nowIndex + 1 : tasks.filter((t) => finished(t.status)).length;
  const endedAt = wrap ? (state.event.endedEarlyAt ?? tasks.map((t) => t.actualEndAt).filter((x): x is string => !!x).sort().at(-1) ?? null) : null;
  const at = (i: number) => `${(i / (dots - 1)) * 100}%`;
  const gap = `${100 / (dots - 1)}%`;

  return (
    <ol className={wrap ? "lp lp-wrap" : "lp"} aria-label="Program progress" style={{ "--lp-w": `${Math.min(760, (dots - 1) * 84)}px` } as CSSProperties}>
      {Array.from({ length: reach }, (_, k) => (
        <span key={`l${k}`} className="lp-line" aria-hidden="true" style={{ left: `calc(${at(k)} + 11px)`, width: `calc(${gap} - 22px)`, "--i": k + 0.5 } as CSSProperties} />
      ))}
      <li className="lp-mark" style={{ left: at(0), "--i": 0 } as CSSProperties}>
        <span className="lp-box lp-box-done"><Tick size={12} /></span>
        <span className="lp-time">
          <span className="visually-hidden">Started </span>
          {formatTime(startedAt, timeZone)}
        </span>
      </li>
      {tasks.map((t, i) => {
        const kind = wrap ? "done" : i === nowIndex ? "now" : finished(t.status) ? "done" : "up";
        const said = kind === "now" ? "on now" : kind === "done" ? (t.status === "skipped" ? "skipped" : "done") : "still to come";
        return (
          <li key={t.id} className="lp-mark" style={{ left: at(i + 1), "--i": i + 1 } as CSSProperties} tabIndex={0} aria-label={`${t.title}, ${said}`}>
            <span className={`lp-dot lp-dot-${kind}${kind === "now" && over ? " lp-dot-over" : ""}`} aria-hidden="true">
              {kind === "done" && <Tick size={11} />}
            </span>
            <span className="lp-tip" aria-hidden="true">{t.title}</span>
          </li>
        );
      })}
      <li className="lp-mark" style={{ left: at(dots - 1), "--i": dots - 1 } as CSSProperties}>
        {wrap ? (
          <span className="lp-box lp-box-done" aria-hidden="true">
            <Tick size={12} />
          </span>
        ) : (
          <span className="lp-box" aria-hidden="true" />
        )}
        <span className="lp-time">
          <span className="visually-hidden">{wrap ? "Ended " : "Ends "}</span>
          {formatTime(endedAt ?? new Date(expectedEnd).toISOString(), timeZone)}
        </span>
        <span className="lp-sub">{wrap ? "ended" : minutesLate > 0 ? `${minutesLate} min later than planned` : "ends around"}</span>
      </li>
    </ol>
  );
}

/** "Item 4 of 10 · Reading · 3 min over", under the event name. */
export function liveMeta(state: LiveState, now: number): string {
  const current = state.tasks.find((t) => t.id === state.currentTaskId);
  if (!current) return state.tasks.every((t) => t.status === "upcoming") ? "Starting" : "Between items";
  const parts = [`Item ${state.tasks.indexOf(current) + 1} of ${state.tasks.length}`, current.title];
  if (current.actualStartAt) {
    const overMin = Math.floor((now - Date.parse(current.actualStartAt) - current.durationMinutes * 60_000) / 60_000);
    if (overMin >= 1) parts.push(`${overMin} min over`);
  }
  return parts.join(" · ");
}

/** When the event should end now: the later of the planned end and what's left of the program from here. */
function expectedEndMs(state: LiveState, now: number): number {
  let left = 0;
  for (const t of state.tasks) {
    if (t.id === state.currentTaskId && t.actualStartAt) {
      left += Math.max(0, Date.parse(t.actualStartAt) + t.durationMinutes * 60_000 - now);
    } else if (t.status === "upcoming") {
      left += t.durationMinutes * 60_000;
    }
  }
  return Math.max(Date.parse(state.event.endAt), now + left);
}

function Tick({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
