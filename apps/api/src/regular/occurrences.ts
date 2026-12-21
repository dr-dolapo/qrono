/**
 * When a team's regular services next happen, worked out in the team's time zone.
 * Weekly, every other week (from an anchor date), or a set week of the month.
 */

export type Frequency = "weekly" | "fortnightly" | "monthly";

export interface RegularService {
  id: string;
  name: string;
  weekday: number; // 0 = Sunday
  frequency: Frequency;
  monthWeek: number | null; // 1–4, or -1 for the last
  anchorDate: string | null; // YYYY-MM-DD
  times: string[]; // "HH:MM", sorted
}

export interface Occurrence {
  serviceId: string;
  name: string;
  date: string; // YYYY-MM-DD, in the team's time zone
  /** One start per service that day, earliest first. */
  startAts: string[];
  times: string[];
}

/** The calendar date and weekday "now" has in a time zone. */
function localToday(now: Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** Minutes a time zone is ahead of UTC at an instant. */
function offsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - instant) / 60_000);
}

/** The instant a wall-clock date and time happens in a time zone. */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  let guess = wall - offsetMinutes(wall, timeZone) * 60_000;
  // Once more, in case the guess crossed a daylight-saving change.
  guess = wall - offsetMinutes(guess, timeZone) * 60_000;
  return new Date(guess);
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const DAY = 86_400_000;

/** Whether a service falls on this date (a UTC-midnight timestamp standing for a local date). */
export function fallsOn(s: RegularService, day: number): boolean {
  const date = new Date(day);
  if (date.getUTCDay() !== s.weekday) return false;
  if (s.frequency === "weekly") return true;
  if (s.frequency === "fortnightly") {
    if (!s.anchorDate) return true;
    const [y, m, d] = s.anchorDate.split("-").map(Number);
    const anchor = Date.UTC(y!, m! - 1, d!);
    const weeks = Math.round((day - anchor) / DAY / 7);
    return Math.abs(weeks) % 2 === 0;
  }
  // Monthly: the nth (or last) of this weekday in the month.
  const nth = Math.floor((date.getUTCDate() - 1) / 7) + 1;
  if (s.monthWeek === -1) return new Date(day + 7 * DAY).getUTCMonth() !== date.getUTCMonth();
  return nth === (s.monthWeek ?? 1);
}

/**
 * The coming occurrences of every service, soonest first, up to `limit`, looking at most
 * `days` ahead. A day counts until its last service has started.
 */
export function upcoming(services: RegularService[], timeZone: string, now = new Date(), limit = 6, days = 70): Occurrence[] {
  const { y, m, d } = localToday(now, timeZone);
  const today = Date.UTC(y, m - 1, d);
  const out: Occurrence[] = [];
  for (let i = 0; i < days && out.length < limit; i++) {
    const day = today + i * DAY;
    const date = ymd(day);
    const sameDay: Occurrence[] = [];
    for (const s of services) {
      if (!s.times.length || !fallsOn(s, day)) continue;
      const startAts = s.times.map((t) => zonedInstant(date, t, timeZone));
      if (startAts.at(-1)!.getTime() <= now.getTime()) continue;
      sameDay.push({ serviceId: s.id, name: s.name, date, times: s.times, startAts: startAts.map((t) => t.toISOString()) });
    }
    sameDay.sort((a, b) => a.startAts[0]!.localeCompare(b.startAts[0]!));
    out.push(...sameDay);
  }
  return out.slice(0, limit);
}

/** The first date on or after today (in the time zone) that falls on a weekday, as YYYY-MM-DD. */
export function nextDateOn(weekday: number, timeZone: string, now = new Date()): string {
  const { y, m, d } = localToday(now, timeZone);
  const today = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 7; i++) if (new Date(today + i * DAY).getUTCDay() === weekday) return ymd(today + i * DAY);
  return ymd(today);
}
