import { Hono } from "hono";
import { z } from "zod";
import { requireVerifiedUser } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId, nowIso } from "../ids";
import { nextDateOn, upcoming, type Frequency, type RegularService } from "../regular/occurrences";
import { MANAGERS, requireMembership } from "../teams/permissions";
import { json } from "../validation";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MAX_SERVICES = 20;
const MAX_TIMES = 6;

const timeField = z
  .string({ error: "Choose a time." })
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, { error: "Choose a time on the hour or at :15, :30 or :45." });

/** A regular service as Admins and Planners send it. Name is optional: it's made from the day. */
export const regularServiceFields = z.object({
  name: z.string().trim().max(80, { error: "Use at most 80 characters." }).optional().transform((v) => v || undefined),
  weekday: z.number({ error: "Choose a day." }).int().min(0).max(6),
  frequency: z.enum(["weekly", "fortnightly", "monthly"], { error: "Choose how often." }).default("weekly"),
  monthWeek: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]).nullable().optional(),
  anchorDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Choose a date." })
    .nullable()
    .optional(),
  times: z
    .array(timeField)
    .min(1, { error: "Add at least one time." })
    .max(MAX_TIMES, { error: `Use at most ${MAX_TIMES} times on one day.` })
    .transform((list) => [...new Set(list)].sort()),
});
export type RegularServiceInput = z.infer<typeof regularServiceFields>;

/** What a service is called when nobody named it: "Sunday service", or "Monday meeting" for other teams. */
export function defaultName(weekday: number, organisationType: string | null): string {
  return `${WEEKDAYS[weekday]} ${organisationType === "church" || organisationType === null ? "service" : "meeting"}`;
}

interface Row {
  id: string;
  name: string;
  weekday: number;
  frequency: Frequency;
  month_week: number | null;
  anchor_date: string | null;
  times: string;
}

const fromRow = (r: Row): RegularService => ({
  id: r.id,
  name: r.name,
  weekday: r.weekday,
  frequency: r.frequency,
  monthWeek: r.month_week,
  anchorDate: r.anchor_date,
  times: (() => {
    try {
      const list = JSON.parse(r.times);
      return Array.isArray(list) ? list.filter((t): t is string => typeof t === "string").sort() : [];
    } catch {
      return [];
    }
  })(),
});

export async function loadRegularServices(db: D1Database, teamId: string): Promise<RegularService[]> {
  const { results } = await db
    .prepare("SELECT id, name, weekday, frequency, month_week, anchor_date, times FROM regular_services WHERE team_id = ? ORDER BY sort_order, created_at")
    .bind(teamId)
    .all<Row>();
  return results.map(fromRow);
}

/** The fields to store: a monthly service gets a week of the month, an every-other-week one a starting date. */
function normalise(body: RegularServiceInput, organisationType: string | null, timeZone: string) {
  return {
    name: body.name ?? defaultName(body.weekday, organisationType),
    weekday: body.weekday,
    frequency: body.frequency,
    monthWeek: body.frequency === "monthly" ? (body.monthWeek ?? 1) : null,
    anchorDate:
      body.frequency === "fortnightly"
        ? body.anchorDate && new Date(`${body.anchorDate}T12:00:00Z`).getUTCDay() === body.weekday
          ? body.anchorDate
          : nextDateOn(body.weekday, timeZone)
        : null,
    times: body.times,
  };
}

/** Statements that add services to a team (sign-up uses these too). */
export function insertRegularServices(db: D1Database, teamId: string, list: RegularServiceInput[], organisationType: string | null, timeZone: string, startAt = 0) {
  return list.map((s, i) => {
    const v = normalise(s, organisationType, timeZone);
    return db
      .prepare("INSERT INTO regular_services (id, team_id, name, weekday, frequency, month_week, anchor_date, times, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(newId(), teamId, v.name, v.weekday, v.frequency, v.monthWeek, v.anchorDate, JSON.stringify(v.times), startAt + i);
  });
}

async function teamBasics(db: D1Database, teamId: string) {
  const t = await db.prepare("SELECT timezone, organisation_type FROM teams WHERE id = ?").bind(teamId).first<{ timezone: string; organisation_type: string | null }>();
  return { timeZone: t?.timezone ?? "UTC", organisationType: t?.organisation_type ?? null };
}

export const regularServices = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  /**
   * The team's regular services, and when they next happen. Each coming date says whether
   * it's already been planned, and which event that is.
   */
  .get("/:teamId/regular-services", async (c) => {
    const teamId = c.req.param("teamId");
    const me = await requireMembership(c, teamId);
    const db = c.env.DB;
    const [services, team] = await Promise.all([loadRegularServices(db, teamId), teamBasics(db, teamId)]);
    const next = upcoming(services, team.timeZone, new Date(), 8);
    const planned = new Map<string, string>();
    if (next.length) {
      const starts = next.flatMap((o) => o.startAts);
      const { results } = await db
        .prepare(`SELECT id, regular_service_id, start_at FROM events WHERE team_id = ? AND regular_service_id IS NOT NULL AND start_at IN (${starts.map(() => "?").join(",")})`)
        .bind(teamId, ...starts)
        .all<{ id: string; regular_service_id: string; start_at: string }>();
      for (const r of results) planned.set(`${r.regular_service_id}|${r.start_at}`, r.id);
    }
    return c.json({
      canEdit: MANAGERS.includes(me.role),
      organisationType: team.organisationType,
      services,
      upcoming: next.map((o) => ({ ...o, eventId: o.startAts.map((s) => planned.get(`${o.serviceId}|${s}`)).find(Boolean) ?? null })),
    });
  })

  .post("/:teamId/regular-services", json(regularServiceFields), async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, MANAGERS);
    const db = c.env.DB;
    const count = await db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(sort_order), -1) AS last FROM regular_services WHERE team_id = ?").bind(teamId).first<{ n: number; last: number }>();
    if ((count?.n ?? 0) >= MAX_SERVICES) fail(409, `A team can have up to ${MAX_SERVICES} regular services.`);
    const team = await teamBasics(db, teamId);
    await db.batch(insertRegularServices(db, teamId, [c.req.valid("json")], team.organisationType, team.timeZone, (count?.last ?? -1) + 1));
    return c.json({ services: await loadRegularServices(db, teamId) }, 201);
  })

  .patch("/:teamId/regular-services/:serviceId", json(regularServiceFields), async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, MANAGERS);
    const db = c.env.DB;
    const team = await teamBasics(db, teamId);
    const v = normalise(c.req.valid("json"), team.organisationType, team.timeZone);
    const res = await db
      .prepare(
        `UPDATE regular_services SET name = ?, weekday = ?, frequency = ?, month_week = ?, anchor_date = ?, times = ?, updated_at = ?
          WHERE id = ? AND team_id = ?`,
      )
      .bind(v.name, v.weekday, v.frequency, v.monthWeek, v.anchorDate, JSON.stringify(v.times), nowIso(), c.req.param("serviceId"), teamId)
      .run();
    if (!res.meta.changes) fail(404, "Regular service not found.");
    return c.json({ services: await loadRegularServices(db, teamId) });
  })

  /** Events already planned from it stay as they are. */
  .delete("/:teamId/regular-services/:serviceId", async (c) => {
    const teamId = c.req.param("teamId");
    await requireMembership(c, teamId, MANAGERS);
    const res = await c.env.DB.prepare("DELETE FROM regular_services WHERE id = ? AND team_id = ?").bind(c.req.param("serviceId"), teamId).run();
    if (!res.meta.changes) fail(404, "Regular service not found.");
    return c.json({ services: await loadRegularServices(c.env.DB, teamId) });
  });
