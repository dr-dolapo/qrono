import { useEffect, useRef } from "react";
import { formatLongDate, formatTime } from "../../time";

/**
 * The moment a program is approved: a rubber stamp lands on the page with a small thud (and a
 * tap of vibration where the device has it), holds for a moment, then settles into the
 * small "Approved" mark beside the status.
 */
export function ApprovalStamp({ name, at, timeZone, onDone }: { name: string; at: string; timeZone: string; onDone: () => void }) {
  // The page re-renders every second (the clock); only the first landing counts.
  const finish = useRef(onDone);
  finish.current = onDone;
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The thud: the page gives a little as the stamp lands.
    const land = window.setTimeout(() => {
      if (!reduce) {
        document.querySelector(".app-main")?.animate(
          [{ transform: "translateY(0)" }, { transform: "translateY(3px)" }, { transform: "translateY(-1px)" }, { transform: "translateY(0)" }],
          { duration: 220, easing: "ease-out" },
        );
      }
      navigator.vibrate?.(30);
    }, reduce ? 0 : 260);
    const done = window.setTimeout(() => finish.current(), reduce ? 2200 : 2600);
    return () => {
      window.clearTimeout(land);
      window.clearTimeout(done);
    };
  }, []);

  return (
    <div className="stamp-stage" role="status">
      <div className="stamp stamp-big">
        <span className="stamp-word">APPROVED</span>
        <span className="stamp-by">
          {name} · {formatTime(at, timeZone)}
        </span>
      </div>
      <span className="visually-hidden">Approved. Everyone is being emailed their part.</span>
    </div>
  );
}

/** The stamp, small, beside the status once a program has been approved. */
export function ApprovedMark({ name, at, timeZone }: { name: string; at: string; timeZone: string }) {
  return (
    <span className="stamp stamp-small" title={`Approved by ${name}, ${formatLongDate(at, timeZone)} at ${formatTime(at, timeZone)}`}>
      <span className="stamp-word">Approved</span>
      <span className="stamp-by">{name}</span>
    </span>
  );
}
