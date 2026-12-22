import { useEffect, useRef, useState } from "react";

/**
 * How the Q's eyes behave:
 * - idle: blinks every few seconds.
 * - follow: blinks, and looks at the pointer (the sign-in pages).
 * - look: glances along the line it's beside (the progress dots in the LIVE banner).
 * - wide: wide awake, the item on now is running over.
 * - asleep: eyes closed, a little "z" floating up; the event is over.
 * Nothing moves for people who ask for reduced motion.
 */
export type LogoMood = "idle" | "follow" | "look" | "wide" | "asleep";

/** The Qrono mark (the "Night glow" app icon) with an optional wordmark. */
export function Logo({ size = 28, wordmark = true, mood = "idle" }: { size?: number; wordmark?: boolean; mood?: LogoMood }) {
  const ref = useRef<SVGSVGElement>(null);
  const [blink, setBlink] = useState(false);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const calm = useReducedMotion();

  // A blink every 3 to 7 seconds, now and then a double one.
  useEffect(() => {
    if (calm || mood === "asleep") return;
    let timer: number;
    const next = () => {
      timer = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 140);
        if (Math.random() < 0.2) window.setTimeout(() => (setBlink(true), window.setTimeout(() => setBlink(false), 120)), 320);
        next();
      }, 3000 + Math.random() * 4000);
    };
    next();
    return () => window.clearTimeout(timer);
  }, [calm, mood]);

  // Following the pointer, a few units at most.
  useEffect(() => {
    if (calm || mood !== "follow") return;
    const move = (e: PointerEvent) => {
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      const dx = e.clientX - (box.left + box.width / 2);
      const dy = e.clientY - (box.top + box.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, d / 240);
      setGaze({ x: (dx / d) * 4 * reach, y: (dy / d) * 3 * reach });
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, [calm, mood]);

  const look = mood === "look" ? { x: 3.5, y: 0.5 } : mood === "follow" ? gaze : { x: 0, y: 0 };
  const wide = mood === "wide";
  const rx = wide ? 6.4 : 5.5;
  const ry = blink ? 0.9 : wide ? 9.2 : 7.5;

  return (
    <span className={`logo logo-${mood}`}>
      <svg ref={ref} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id="qrono-logo-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#17112B" />
            <stop offset="1" stopColor="#050409" />
          </linearGradient>
        </defs>
        <rect width="100" height="100" rx="23" fill="url(#qrono-logo-bg)" />
        <g transform="translate(50 50) scale(1.08) translate(-51 -49)">
          <circle cx="49" cy="47" r="27" fill="none" stroke="#A97BFF" strokeWidth="10" />
          {mood === "asleep" ? (
            <g fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round">
              <path d="M36 46 q5 4.5 10 0" />
              <path d="M52 46 q5 4.5 10 0" />
            </g>
          ) : (
            <g className="logo-eyes" style={{ transform: `translate(${look.x}px, ${look.y}px)` }}>
              <ellipse cx="41" cy="45" rx={rx} ry={ry} fill="#FFFFFF" />
              <ellipse cx="57" cy="45" rx={rx} ry={ry} fill="#FFFFFF" />
            </g>
          )}
          <line x1="68" y1="66" x2="80" y2="78" stroke="#A97BFF" strokeWidth="11" strokeLinecap="round" />
        </g>
      </svg>
      {mood === "asleep" && !calm && (
        <span className="logo-z" aria-hidden="true" style={{ left: size * 0.72, top: -size * 0.15 }}>
          z
        </span>
      )}
      {wordmark ? <span className="logo-word">Qrono</span> : <span className="visually-hidden">Qrono</span>}
    </span>
  );
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduce;
}
