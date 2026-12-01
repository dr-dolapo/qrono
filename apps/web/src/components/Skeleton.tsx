import { useLayoutEffect } from "react";

/**
 * Grey placeholder rows that pulse while a page loads. When it goes, whatever replaced it fades
 * in through a soft blur: for a moment the page root carries `data-revealing`, and CSS animates
 * anything newly shown (elements already on screen, like the page title, are left alone).
 */
export function Skeleton({ rows = 3, small = false }: { rows?: number; small?: boolean }) {
  useLayoutEffect(
    () => () => {
      // Small inline placeholders (inside a page that's already shown) don't re-reveal the page.
      if (small) return;
      const root = document.documentElement;
      root.dataset.revealing = "";
      window.setTimeout(() => delete root.dataset.revealing, 450);
    },
    [small],
  );
  return (
    <div className={small ? "skeleton is-small" : "skeleton"} aria-busy="true" aria-live="polite">
      <span className="visually-hidden">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row" aria-hidden="true">
          <i />
          <i />
        </div>
      ))}
    </div>
  );
}
