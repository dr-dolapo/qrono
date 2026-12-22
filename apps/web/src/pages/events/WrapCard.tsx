import { Logo } from "../../components/Logo";
import type { LiveState } from "../../useLiveEvent";
import { formatDuration, formatTime } from "../../time";

/** "7 items · 1 h 47 min · ended 12:07 PM", from the room's last state. */
export function wrapSummary(state: LiveState, timeZone: string): { line: string } {
  const done = state.tasks.filter((t) => t.status === "done").length;
  const skipped = state.tasks.filter((t) => t.status === "skipped").length;
  const started = state.tasks.map((t) => t.actualStartAt).filter((x): x is string => !!x).sort()[0];
  const ended = state.event.endedEarlyAt ?? state.tasks.map((t) => t.actualEndAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const parts = [`${done} ${done === 1 ? "item" : "items"}${skipped ? ` (${skipped} skipped)` : ""}`];
  if (started && ended) parts.push(formatDuration(Math.max(1, Math.round((Date.parse(ended) - Date.parse(started)) / 60_000))));
  if (ended) parts.push(`ended ${formatTime(ended, timeZone)}`);
  return { line: parts.join(" · ") };
}

/** After the dots have lit up: a moment to breathe. */
export function WrapCard({ line, onClose }: { line: string; onClose: () => void }) {
  return (
    <section className="wrap-card" aria-labelledby="wrap-title">
      <Logo size={44} wordmark={false} />
      <div className="wrap-text">
        <h2 id="wrap-title">That's a wrap.</h2>
        <p>{line}</p>
      </div>
      <button type="button" className="wrap-close" onClick={onClose} aria-label="Close">
        ×
      </button>
    </section>
  );
}
