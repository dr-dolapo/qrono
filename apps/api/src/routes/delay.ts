import { Hono } from "hono";
import { z } from "zod";
import { currentUser, requireVerifiedUser } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { loadEvent } from "../events/access";
import { assertTeamCanPlan } from "../billing/state";
import { eventDetail, resyncSchedule } from "../events/detail";
import { nowIso } from "../ids";
import { writeBaseline } from "../live/changes";
import { loadTeam } from "../teams/settings";
import { json } from "../validation";
import { postNotice } from "./broadcasts";
import { liveCommand } from "./live";

/**
 * Delaying the start (Admins and Planners): the whole program moves with it. Not emailed:
 * everyone's screens update, and (if asked) a chat message tells everyone on the program,
 * pushed to their phones.
 */
export const delay = new Hono<AppEnv>()
  .use(requireVerifiedUser)
  .post(
    "/:eventId/delay",
    json(z.object({ startAt: z.string({ error: "Choose a new start time." }).refine((v) => !Number.isNaN(Date.parse(v)), "Choose a new start time."), tell: z.boolean().default(true) })),
    async (c) => {
      const access = await loadEvent(c, c.req.param("eventId"));
      const { event } = access;
      if (!access.canManage) fail(403, "Only Admins and Planners can delay the start.");
      await assertTeamCanPlan(c, event.team_id);
      if (event.status !== "approved") fail(409, "Only a program that hasn't started yet can be delayed.", { code: "event_not_waiting" });
      const { startAt, tell } = c.req.valid("json");
      const from = Date.parse(event.start_at);
      const to = Date.parse(startAt);
      if (to <= from) fail(400, "Please check the highlighted fields.", { fields: { startAt: "Choose a time after the current start." } });
      if (to < Date.now() - 60_000) fail(400, "Please check the highlighted fields.", { fields: { startAt: "Choose a time that hasn't passed yet." } });
      const shift = to - from;

      const db = c.env.DB;
      await db
        .prepare("UPDATE events SET delayed_from = COALESCE(delayed_from, start_at), start_at = ?, end_at = ?, start_reminded_at = NULL, updated_at = ? WHERE id = ?")
        .bind(new Date(to).toISOString(), new Date(Date.parse(event.end_at) + shift).toISOString(), nowIso(), event.id)
        .run();
      await resyncSchedule(c, event.id);
      // Not emailed: unless other changes are waiting to go out, this becomes the new baseline.
      const pending = await db.prepare("SELECT notify_after FROM events WHERE id = ?").bind(event.id).first<{ notify_after: string | null }>();
      if (!pending?.notify_after) await writeBaseline(db, event.id);
      await liveCommand(c, event.id, "edited", currentUser(c).id);

      if (tell) {
        const team = (await loadTeam(db, event.team_id))!;
        const time = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: team.clock_format !== "24h", timeZone: event.timezone })
          .format(new Date(to))
          .replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
        const minutes = Math.round(shift / 60_000);
        const later = minutes < 60 ? `${minutes} min later` : `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min ` : ""}later`;
        await postNotice(c, event.id, currentUser(c).id, `Start delayed to ${time} (${later}).`);
      }
      return c.json(await eventDetail(c, await loadEvent(c, event.id)));
    },
  );
