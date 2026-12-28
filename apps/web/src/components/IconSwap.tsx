import clsx from "clsx";
import type { ReactNode } from "react";

/** Two icons in one spot: the shown one blurs and shrinks out as the other blurs in. */
export function IconSwap({ show, a, b }: { show: "a" | "b"; a: ReactNode; b: ReactNode }) {
  return (
    <span className="icon-swap" aria-hidden="true">
      <span className={clsx(show === "a" ? "is-on" : "is-off")}>{a}</span>
      <span className={clsx(show === "b" ? "is-on" : "is-off")}>{b}</span>
    </span>
  );
}

/** A tick that draws itself: a stroke along the line, for a moment of "done". */
export function CheckDraw({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg className={clsx("check-draw", className)} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12 5 5 9-10" pathLength={1} />
    </svg>
  );
}
