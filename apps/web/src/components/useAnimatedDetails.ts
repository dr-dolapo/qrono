import { useEffect, type RefObject } from "react";

const CLOSE_MS = 250;

/**
 * Makes every <details> inside `ref` grow open and shrink closed instead of snapping.
 * The <details> keeps its native meaning; CSS animates `.accordion-panel` (grid rows 0fr → 1fr)
 * while `data-open` is set, and the element only really closes once the shrink has finished.
 */
export function useAnimatedDetails(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const d of root.querySelectorAll("details")) if (d.open) d.dataset.open = "true";
    const onClick = (e: MouseEvent) => {
      const summary = (e.target as HTMLElement).closest("summary");
      const details = summary?.parentElement;
      if (!summary || !(details instanceof HTMLDetailsElement) || !root.contains(details)) return;
      e.preventDefault();
      if (!details.open) {
        details.open = true;
        void details.offsetHeight;
        details.dataset.open = "true";
      } else {
        delete details.dataset.open;
        window.setTimeout(() => {
          if (!details.dataset.open) details.open = false;
        }, reduce ? 0 : CLOSE_MS);
      }
    };
    root.addEventListener("click", onClick);
    return () => root.removeEventListener("click", onClick);
  });
}
