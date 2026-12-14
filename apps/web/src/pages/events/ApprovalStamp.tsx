import { useEffect, useRef } from "react";
import { formatTime } from "../../time";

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

/**
 * Records that this browser has shown the stamp for an event. Returns true the first time
 * (show it), false after (don't). Without storage, it's not shown rather than shown every time.
 */
export function markStampSeen(eventId: string): boolean {
  const key = `qrono:stamp-seen:${eventId}`;
  try {
    if (window.localStorage.getItem(key)) return false;
    window.localStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}
