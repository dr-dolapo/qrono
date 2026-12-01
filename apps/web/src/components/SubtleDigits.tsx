import { useRef } from "react";

/**
 * Text whose changed characters slide and swap through a faint blur (the rest stay still),
 * rising when the number goes up and falling when it goes down. Used for countdown digits.
 */
export function SubtleDigits({ value, down = true }: { value: string; down?: boolean }) {
  const prev = useRef(value);
  const shown = useRef(value);
  if (shown.current !== value) {
    prev.current = shown.current;
    shown.current = value;
  }
  const old = prev.current;
  const same = old.length === value.length;
  return (
    <span className="subtle" style={{ ["--subtle-dir" as string]: down ? -1 : 1 }}>
      {[...value].map((ch, i) =>
        same && old[i] !== ch ? (
          <span key={`${i}-${ch}-${value}`} className="subtle-slot">
            <span className="subtle-old" aria-hidden="true">
              {old[i]}
            </span>
            <span className="subtle-new">{ch}</span>
          </span>
        ) : (
          <span key={`${i}-s`}>{ch}</span>
        ),
      )}
    </span>
  );
}
