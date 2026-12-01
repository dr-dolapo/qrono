import clsx from "clsx";
import { useState, type CSSProperties } from "react";

const COLOURS = ["#2bb5a0", "#4a9be8", "#e89a20", "#a44be9", "#e8607a", "#5c6ac4"];

/** The same person always gets the same colour, picked from their name. */
function colourFor(name: string): string {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length]!;
}

/** Coloured initial for a person. Decorative: their name is always shown beside it. */
export function Avatar({ name, size = 30, className }: { name: string; size?: number; className?: string }) {
  return (
    <span
      className={clsx("avatar", className)}
      aria-hidden="true"
      style={{ background: colourFor(name), width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * Up to three overlapping avatars. On hover the face under the pointer lifts and its neighbours
 * follow a little (less the further away), then they spring back when the pointer leaves.
 */
export function AvatarStack({ names }: { names: string[] }) {
  const [active, setActive] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  return (
    <span
      className={clsx("avatar-stack", leaving && "is-leaving")}
      aria-hidden="true"
      onMouseLeave={() => {
        setLeaving(true);
        setActive(null);
      }}
    >
      {names.slice(0, 3).map((n, i) => {
        const d = active === null ? null : Math.abs(i - active);
        const style = { "--lift": d === null ? "0px" : `${(-4 * 0.45 ** d).toFixed(2)}px`, "--grow": d === 0 ? 1.05 : 1 } as CSSProperties;
        return (
          <span
            key={`${n}-${i}`}
            className="avatar-lift"
            style={style}
            onMouseEnter={() => {
              setLeaving(false);
              setActive(i);
            }}
          >
            <Avatar name={n} size={22} />
          </span>
        );
      })}
    </span>
  );
}
