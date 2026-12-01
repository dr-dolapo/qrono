import { useEffect, useRef, useState } from "react";

const MS = 150;

/**
 * A label that changes in place ("Send" → "Sending…" → "Sent"): the old words lift away through
 * a quick blur and the new ones rise into place. Screen readers just get the new text.
 */
export function SwapText({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  const [phase, setPhase] = useState<"rest" | "exit" | "enter">("rest");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (text === shown) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setShown(text);
    setPhase("exit");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setShown(text);
      setPhase("enter");
      requestAnimationFrame(() => requestAnimationFrame(() => setPhase("rest")));
    }, MS);
    return () => window.clearTimeout(timer.current);
  }, [text, shown]);
  return (
    <span className={`swap-text is-${phase}`}>
      {shown}
    </span>
  );
}
