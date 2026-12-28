import NumberFlow, { NumberFlowGroup } from "@number-flow/react";

/**
 * Text with numbers in it ("in 20 h 52 min", "3 min late") where each number rolls to its
 * new value instead of flicking, so you can see time moving and which way. The words stay put.
 * trend: -1 when the numbers count down (the default), 1 when they count up.
 */
export function RollingText({ text, trend = -1 }: { text: string; trend?: -1 | 1 }) {
  const parts = text.split(/(\d+)/);
  let n = 0;
  return (
    <NumberFlowGroup>
      <span className="rolling-text" aria-label={text}>
        {parts.map((part, i) =>
          /^\d+$/.test(part) ? (
            <NumberFlow key={`n${n++}`} value={Number(part)} trend={trend} format={{ minimumIntegerDigits: part.length, useGrouping: false }} aria-hidden="true" />
          ) : part ? (
            <span key={i} aria-hidden="true">
              {part}
            </span>
          ) : null,
        )}
      </span>
    </NumberFlowGroup>
  );
}
