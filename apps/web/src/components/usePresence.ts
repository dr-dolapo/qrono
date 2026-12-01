import { useEffect, useState } from "react";

/**
 * Keeps something on screen for a moment after it's asked to go, so it can animate out.
 * Returns whether to render it and whether it's on its way out (add a closing class then).
 */
export function usePresence(open: boolean, exitMs = 150) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) return setMounted(true);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setMounted(false);
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);
  return { mounted: open || mounted, closing: !open && mounted };
}
