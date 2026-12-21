import { useId } from "react";
import { Icon } from "./Icon";
import { formatTime } from "../time";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const QUARTER_HOURS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);
const MONTH_WEEKS = [
  { value: 1, label: "First" },
  { value: 2, label: "Second" },
  { value: 3, label: "Third" },
  { value: 4, label: "Fourth" },
  { value: -1, label: "Last" },
] as const;

/** One regular service as edited: a day, how often, and one or more times. */
export interface ServiceDraft {
  weekday: number;
  frequency: "weekly" | "fortnightly" | "monthly";
  monthWeek: number | null;
  times: string[];
}

export const clockLabel = (hhmm: string) => formatTime(`2000-01-01T${hhmm}:00.000Z`, "UTC");

/** "Every Sunday", "Every other Saturday", "First Friday of the month". */
export function howOften(s: Pick<ServiceDraft, "weekday" | "frequency" | "monthWeek">): string {
  const day = WEEKDAYS[s.weekday];
  if (s.frequency === "fortnightly") return `Every other ${day}`;
  if (s.frequency === "monthly") return `${MONTH_WEEKS.find((w) => w.value === (s.monthWeek ?? 1))?.label ?? "First"} ${day} of the month`;
  return `Every ${day}`;
}

/** "7:00, 9:00 and 11:00 AM"-style list of a day's times. */
export function timesLabel(times: string[]): string {
  const labels = times.map(clockLabel);
  return labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

/**
 * A row for one regular service: the day, how often (every week to start with), and its times
 * as chips. Several times on one day are services planned as one program.
 */
export function ServiceRow({
  value,
  onChange,
  onRemove,
  error,
}: {
  value: ServiceDraft;
  onChange: (next: ServiceDraft) => void;
  onRemove?: () => void;
  error?: string;
}) {
  const id = useId();
  const set = (patch: Partial<ServiceDraft>) => onChange({ ...value, ...patch });
  const free = QUARTER_HOURS.filter((t) => !value.times.includes(t));
  return (
    <div className="rs-row">
      <div className="rs-row-fields">
        <label className="visually-hidden" htmlFor={`${id}-day`}>
          Day
        </label>
        <select id={`${id}-day`} className="select rs-day" value={value.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
          {WEEKDAYS.map((d, i) => (
            <option key={d} value={i}>
              {d}
            </option>
          ))}
        </select>
        <label className="visually-hidden" htmlFor={`${id}-often`}>
          How often
        </label>
        <select
          id={`${id}-often`}
          className="select rs-often"
          value={value.frequency}
          onChange={(e) => {
            const frequency = e.target.value as ServiceDraft["frequency"];
            set({ frequency, monthWeek: frequency === "monthly" ? (value.monthWeek ?? 1) : null });
          }}
        >
          <option value="weekly">Every week</option>
          <option value="fortnightly">Every 2 weeks</option>
          <option value="monthly">Monthly</option>
        </select>
        {value.frequency === "monthly" && (
          <>
            <label className="visually-hidden" htmlFor={`${id}-week`}>
              Which {WEEKDAYS[value.weekday]} of the month
            </label>
            <select id={`${id}-week`} className="select rs-week" value={value.monthWeek ?? 1} onChange={(e) => set({ monthWeek: Number(e.target.value) })}>
              {MONTH_WEEKS.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label} {WEEKDAYS[value.weekday]}
                </option>
              ))}
            </select>
          </>
        )}
        {onRemove && (
          <button type="button" className="icon-button rs-remove" onClick={onRemove} aria-label={`Remove ${howOften(value)}`}>
            <Icon name="x" />
          </button>
        )}
      </div>
      <div className="rs-times" role="group" aria-label="Times">
        {value.times.map((t) => (
          <span key={t} className="rs-time">
            {clockLabel(t)}
            <button type="button" onClick={() => set({ times: value.times.filter((x) => x !== t) })} aria-label={`Remove ${clockLabel(t)}`}>
              <Icon name="x" />
            </button>
          </span>
        ))}
        {value.times.length < 6 && (
          <span className="rs-add-time">
            <label className="visually-hidden" htmlFor={`${id}-time`}>
              Add a time
            </label>
            <select
              id={`${id}-time`}
              value=""
              onChange={(e) => e.target.value && set({ times: [...value.times, e.target.value].sort() })}
              aria-invalid={error ? true : undefined}
            >
              <option value="">{value.times.length ? "+ Another time" : "+ Add a time"}</option>
              {free.map((t) => (
                <option key={t} value={t}>
                  {clockLabel(t)}
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
