import { Popover } from "@base-ui/react/popover";
import { useState, type KeyboardEvent } from "react";
import { addDays, formatDayLabel } from "../time";
import { Icon } from "./Icon";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * A day field that reads "Friday, 11th December" instead of 12/11/2026, which people read
 * differently depending on where they're from. Clicking it opens a month calendar.
 */
export function DayPicker({
  id,
  value,
  min,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  /** "YYYY-MM-DD". */
  value: string;
  min?: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState((value || min || new Date().toISOString().slice(0, 10)).slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length }, (_, i) => addDays(first, i));
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const shift = (n: number) => setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
  const canGoBack = !min || month > min.slice(0, 7);

  const choose = (day: string) => {
    onChange(day);
    setOpen(false);
  };

  // Arrow keys move a day or a week; the month follows.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, day: string) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    let next = addDays(day, step);
    if (min && next < min) next = min;
    if (next.slice(0, 7) !== month) setMonth(next.slice(0, 7));
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus());
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setMonth((value || min || first).slice(0, 7));
      }}
    >
      <Popover.Trigger id={id} className="day-input" disabled={disabled} aria-invalid={invalid || undefined}>
        <span>{value ? formatDayLabel(value) : "Choose a day"}</span>
        <Icon name="calendar" size={16} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="popover-positioner">
          <Popover.Popup className="popover day-pop" initialFocus={() => document.querySelector<HTMLElement>(`[data-day="${value}"]`) ?? null}>
            <div className="day-pop-head">
              <button type="button" className="day-nav" onClick={() => shift(-1)} disabled={!canGoBack} aria-label="Previous month">
                ‹
              </button>
              <Popover.Title className="day-pop-title">{monthName}</Popover.Title>
              <button type="button" className="day-nav" onClick={() => shift(1)} aria-label="Next month">
                ›
              </button>
            </div>
            <div className="day-grid" role="grid">
              {WEEKDAYS.map((w) => (
                <span key={w} className="day-wd" aria-hidden="true">
                  {w}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`b${i}`} />
              ))}
              {days.map((d) => {
                const past = !!min && d < min;
                return (
                  <button
                    key={d}
                    type="button"
                    data-day={d}
                    className="day-cell"
                    aria-pressed={d === value}
                    aria-label={formatDayLabel(d)}
                    aria-current={d === min ? "date" : undefined}
                    disabled={past}
                    tabIndex={d === value || (!value && d === min) ? 0 : -1}
                    onClick={() => choose(d)}
                    onKeyDown={(e) => onKey(e, d)}
                  >
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
