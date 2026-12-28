import { useLayoutEffect, useRef } from "react";

/**
 * A highlight that slides between the options of a `.segmented` control instead of blinking
 * from one to the next. It measures the `.is-on` option and moves a pill (the container's
 * ::before) under it. The first measure doesn't animate, so the page doesn't open with a slide.
 */
export function useSegmentPill<T extends HTMLElement>(active: unknown) {
  const ref = useRef<T>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>(".segment.is-on");
      if (!on) return box.classList.remove("has-pill");
      box.style.setProperty("--pill-x", `${on.offsetLeft}px`);
      box.style.setProperty("--pill-y", `${on.offsetTop}px`);
      box.style.setProperty("--pill-w", `${on.offsetWidth}px`);
      box.style.setProperty("--pill-h", `${on.offsetHeight}px`);
      box.classList.add("has-pill");
    };
    if (!placed.current) {
      box.classList.add("pill-still");
      place();
      requestAnimationFrame(() => box.classList.remove("pill-still"));
      placed.current = true;
    } else place();
    const ro = new ResizeObserver(place);
    ro.observe(box);
    return () => ro.disconnect();
  }, [active]);
  return ref;
}
