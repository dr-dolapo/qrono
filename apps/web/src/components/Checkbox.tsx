import type { InputHTMLAttributes } from "react";

/** A real checkbox, drawn by us: the box fills, then the tick draws itself in. */
export function Checkbox(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <span className="check">
      <input type="checkbox" {...props} />
      <svg viewBox="0 0 10.17 10.17" aria-hidden="true">
        <path d="M1 5.52L3.92 9.17L9.17 1" />
      </svg>
    </span>
  );
}
