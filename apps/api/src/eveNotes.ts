import type { Env } from "./env";
import { notifyNote } from "./inbox";
import { formatClockTime } from "./mail";

const HOUR = 3_600_000;
/** From 8:30 PM, in the event's own time zone, on the day before. */
const FROM = "20:30";
/** Not after midnight: nobody wants a note at 2 AM. */
const UNTIL = "23:59";

/** "YYYY-MM-DD" and "HH:MM" for a moment in a time zone. */
function wall(ms: number, timeZone: string): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

const dayBefore = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
};

interface EveEvent {
  id: string;
  name: string;
  start_at: string;
  timezone: string;
  team_id: string;
  created_by: string;
  clock_format: "12h" | "24h";
}

/**
 * "Tomorrow is ready. Sleep well." The evening before an approved event, the person who planned
 * it and whoever approved it get one quiet note (Inbox + push). If something still needs doing
 * (someone without an email, who won't get their part), it says that instead, kindly.
 * Sent once per event; returns how many events were noted.
 */
export async function sendEveNotes(env: Pick<Env, "DB" | "EXPO_ACCESS_TOKEN">, now = Date.now()): Promise<number> {
  const db = env.DB;
  const { results: events } = await db
    .prepare(
      `SELECT e.id, e.name, e.start_at, e.timezone, e.team_id, e.created_by, t.clock_format
         FROM events e JOIN teams t ON t.id = e.team_id
        WHERE e.status = 'approved' AND e.eve_noted_at IS NULL AND e.start_at > ? AND e.start_at <= ?`,
    )
    .bind(new Date(now).toISOString(), new Date(now + 30 * HOUR).toISOString())
    .all<EveEvent>();

  let noted = 0;
  for (const event of events) {
    const today = wall(now, event.timezone);
    const startDay = wall(Date.parse(event.start_at), event.timezone).day;
    if (today.day !== dayBefore(startDay) || today.time < FROM || today.time > UNTIL) continue;
    // Claim it first, so overlapping runs never send it twice.
    const claim = await db.prepare("UPDATE events SET eve_noted_at = ? WHERE id = ? AND eve_noted_at IS NULL").bind(new Date(now).toISOString(), event.id).run();
    if (!claim.meta.changes) continue;

    const [tasks, people, approvers, submitter] = await Promise.all([
      db
        .prepare(
"SELECT id FROM tasks WHERE event_id = ?",
        )
        .bind(event.id)
        .all<{ id: string }>(),
      db
        .prepare("SELECT COUNT(*) AS n FROM event_participants WHERE event_id = ? AND user_id IS NULL AND COALESCE(guest_email, '') = ''")
        .bind(event.id)
        .first<{ n: number }>(),
      db.prepare("SELECT user_id FROM event_approvers WHERE event_id = ? AND approved_at IS NOT NULL").bind(event.id).all<{ user_id: string }>(),
      db
        .prepare("SELECT changed_by FROM event_status_changes WHERE event_id = ? AND to_status = 'review' ORDER BY changed_at DESC, rowid DESC LIMIT 1")
        .bind(event.id)
        .first<{ changed_by: string | null }>(),
    ]);
    const items = tasks.results;
    if (!items.length) continue;
    const firstAt = formatClockTime(event.start_at, event.timezone, event.clock_format);
    const count = `${items.length} ${items.length === 1 ? "item" : "items"}`;
    // Every item has a length and someone on it by now (approval needs that); what can still be
    // missing is an email for someone who isn't on Qrono.
    const noEmail = people?.n ?? 0;
    const title = noEmail ? `${event.name} is almost ready` : "Tomorrow is ready.";
    const body = noEmail
      ? `${count}, starting at ${firstAt}. ${noEmail === 1 ? "1 person has" : `${noEmail} people have`} no email, so someone will need to tell them their part. There's still time tonight.`
      : `${event.name}: ${count}, everyone has their part, and the first one starts at ${firstAt}. Sleep well.`;

    const recipients = [event.created_by, submitter?.changed_by, ...approvers.results.map((a) => a.user_id)].filter((x): x is string => !!x);
    await notifyNote(env, recipients, { kind: "eve_ready", teamId: event.team_id, eventId: event.id, title, body });
    noted++;
  }
  return noted;
}
