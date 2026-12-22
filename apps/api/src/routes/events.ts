import { Hono } from "hono";
import { z } from "zod";
import { inBackground, requireVerifiedUser } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { isPublished, loadEditableEvent, loadEvent, type EventRow } from "../events/access";
import { assertTeamCanPlan } from "../billing/state";
import { eventDetail, resyncSchedule } from "../events/detail";
import { listExtras } from "../events/listExtras";
import { AGENDA_DURATIONS, isAgendaDuration } from "../events/durations";
import { newId, nowIso } from "../ids";
import { markChanged } from "../live/changes";
import { liveCommand } from "./live";
import { MANAGERS, requireMembership } from "../teams/permissions";
import { emailField, json, timezoneField } from "../validation";

// ───────────── Field rules ─────────────

const isoDate = z
  .string({ error: "Choose a date and time." })
  .refine((v) => !Number.isNaN(Date.parse(v)) && /T/.test(v), { error: "Choose a valid date and time." })
  .transform((v) => new Date(v).toISOString());

const eventName = z.string({ error: "Enter a name for the event." }).trim().min(2, { error: "Use at least 2 characters." }).max(120, { error: "Use at most 120 characters." });
const description = z.string().trim().max(2000, { error: "Use at most 2,000 characters." }).nullable().optional();
const progressionMode = z.enum(["auto", "manual"]);

/**
 * An event has a name and a start. It ends when its agenda does, so there's no end
 * time to enter, and it uses the team's time zone (a team setting).
 */
const eventFields = z.object({
  name: eventName,
  description,
  startAt: isoDate,
  progressionMode: progressionMode.optional(),
});
/** Creating can name a time zone (other clients, imports); the web app always uses the team's. */
const newEventFields = eventFields.extend({
  timezone: timezoneField.optional(),
  /** More services the same day with the same program (9:00 and 11:00 after a 7:00 start). */
  alsoAt: z.array(isoDate).max(5, { error: "Use at most 6 services on one day." }).optional(),
  /** The regular service this is planned from. */
  regularServiceId: z.string().min(1).optional(),
});

const stageFields = z.object({
  name: z.string({ error: "Enter a stage name." }).trim().min(1, { error: "Enter a stage name." }).max(80, { error: "Use at most 80 characters." }),
  venue: z.string().trim().max(120).nullable().optional(),
});

const taskFields = z.object({
  title: z.string({ error: "Enter a title." }).trim().min(1, { error: "Enter a title." }).max(120, { error: "Use at most 120 characters." }),
  description,
  stageId: z.string().nullable().optional(),
  /** Optional in a draft (null or left out: no length yet); needed before it's sent or published. */
  durationMinutes: z
    .number({ error: "Choose a duration." })
    .int({ error: "Choose a duration." })
    .refine(isAgendaDuration, { error: `Choose a duration from the list (${AGENDA_DURATIONS[0]}–${AGENDA_DURATIONS.at(-1)} minutes).` })
    .nullable()
    .optional(),
  assigneeIds: z.array(z.string()).max(50).optional(),
  /** Who runs it, from the team's people list. Takes the place of assigneeIds; adds them to the event as needed. */
  who: z
    .array(z.union([z.object({ participantId: z.string() }), z.object({ userId: z.string() }), z.object({ contactId: z.string() })]))
    .min(1, { error: "Choose who runs this." })
    .max(50)
    .optional(),
});

/** Start times are on the quarter hour (in the event's time zone) and not in the past. */
const checkStart = (startAt: string, timeZone: string) => {
  const minute = Number(new Intl.DateTimeFormat("en-US", { timeZone, minute: "numeric" }).format(new Date(startAt)));
  if (minute % 15 !== 0 || new Date(startAt).getUTCSeconds() !== 0) {
    fail(400, "Please check the highlighted fields.", { fields: { startAt: "Choose a start time on the hour or at :15, :30 or :45." } });
  }
  // A minute's grace for the time it takes to submit the form.
  if (Date.parse(startAt) < Date.now() - 60_000) {
    fail(400, "Please check the highlighted fields.", { fields: { startAt: "Choose a time from now on." } });
  }
};

// ───────────── Team-level routes: list and create ─────────────

export const teamEvents = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  /** Events for the team: everything for Admins/Planners, the ones they're in for Members. */
  .get("/:teamId/events", async (c) => {
    const teamId = c.req.param("teamId");
    const me = await requireMembership(c, teamId);
    const canManage = MANAGERS.includes(me.role);
    const { results } = await c.env.DB.prepare(
      `SELECT e.id, e.name, e.start_at, e.end_at, e.timezone, e.status,
              (SELECT COUNT(*) FROM tasks t WHERE t.event_id = e.id) AS task_count,
              (SELECT COUNT(*) FROM event_participants p WHERE p.event_id = e.id) AS participant_count,
              (SELECT COUNT(*) FROM event_participants p
                WHERE p.event_id = e.id AND p.user_id IS NULL AND (p.guest_email IS NULL OR p.guest_email = '')) AS missing_email_count,
              (e.status = 'review' AND EXISTS (
                SELECT 1 FROM event_approvers a WHERE a.event_id = e.id AND a.user_id = ? AND a.approved_at IS NULL)) AS awaiting_me
         FROM events e
        WHERE e.team_id = ?
          AND (? OR EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id = e.id AND p.user_id = ?))
        ORDER BY e.start_at`,
    )
      .bind(me.user_id, teamId, canManage ? 1 : 0, me.user_id)
      .all<{
        id: string;
        name: string;
        start_at: string;
        end_at: string;
        timezone: string;
        status: string;
        task_count: number;
        participant_count: number;
        missing_email_count: number;
        awaiting_me: number;
      }>();
    const extras = await listExtras(c.env.DB, results.map((e) => e.id), me.user_id);
    return c.json({
      canCreate: canManage,
      events: results.map((e) => ({
        id: e.id,
        name: e.name,
        startAt: e.start_at,
        endAt: e.end_at,
        timezone: e.timezone,
        status: e.status,
        taskCount: e.task_count,
        participantCount: e.participant_count,
        // Only managers see who's missing an email; everyone else gets 0.
        missingEmailCount: canManage ? e.missing_email_count : 0,
        awaitingMyApproval: e.awaiting_me === 1,
        ...extras.get(e.id)!,
      })),
    });
  })

  /** QR019 / QR022: create a draft event with its start and end time. */
  .post("/:teamId/events", json(newEventFields), async (c) => {
    const teamId = c.req.param("teamId");
    const me = await requireMembership(c, teamId, MANAGERS);
    await assertTeamCanPlan(c, teamId);
    const body = c.req.valid("json");
    const team = await c.env.DB.prepare("SELECT timezone, default_progression FROM teams WHERE id = ?")
      .bind(teamId)
      .first<{ timezone: string; default_progression: "auto" | "manual" }>();
    const timeZone = body.timezone ?? team?.timezone ?? "UTC";
    const starts = [...new Set([body.startAt, ...(body.alsoAt ?? [])])].sort();
    for (const start of starts) checkStart(start, timeZone);
    if (body.regularServiceId) {
      const own = await c.env.DB.prepare("SELECT 1 FROM regular_services WHERE id = ? AND team_id = ?").bind(body.regularServiceId, teamId).first();
      if (!own) fail(400, "That regular service isn't on this team.");
    }
    // Several services that day: one event each, planned together as one program.
    const groupId = starts.length > 1 ? newId() : null;
    const ids = starts.map(() => newId());
    await c.env.DB.batch(
      starts.flatMap((start, i) => [
        c.env.DB.prepare(
          `INSERT INTO events (id, team_id, name, description, start_at, end_at, timezone, progression_mode, created_by, regular_service_id, service_group_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          ids[i],
          teamId,
          body.name,
          body.description || null,
          start,
          // Until the agenda has items, the event "ends" a minute after it starts.
          new Date(Date.parse(start) + 60_000).toISOString(),
          timeZone,
          body.progressionMode ?? team?.default_progression ?? "manual",
          me.user_id,
          body.regularServiceId ?? null,
          groupId,
        ),
        c.env.DB.prepare("INSERT INTO event_status_changes (id, event_id, from_status, to_status, changed_by) VALUES (?, ?, NULL, 'draft', ?)").bind(newId(), ids[i], me.user_id),
      ]),
    );
    const id = ids[0]!;
    return c.json({ event: { id }, eventIds: ids }, 201);
  });

// ───────────── Event-level routes ─────────────

export const events = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  .get("/:eventId", async (c) => {
    const access = await loadEvent(c, c.req.param("eventId"));
    return c.json(await eventDetail(c, access));
  })

  /** QR020: edit a draft event's details. */
  .patch("/:eventId", json(eventFields.partial()), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const body = c.req.valid("json");
    // Once approved, the event's details are locked: everyone has been told the name and time.
    // Only a delay (from the live controls) can move the start after that.
    if (event.status !== "draft" && event.status !== "review") {
      const changes =
        (body.name !== undefined && body.name !== event.name) ||
        (body.startAt !== undefined && body.startAt !== event.start_at) ||
        (body.description !== undefined && (body.description || null) !== event.description);
      if (changes) {
        fail(409, "This event is approved, so its name, description and start time can't change. To start later, delay it from the live controls.", {
          code: "event_locked",
        });
      }
    }
    if (body.startAt && body.startAt !== event.start_at) checkStart(body.startAt, event.timezone);
    const next = {
      name: body.name ?? event.name,
      description: body.description === undefined ? event.description : body.description || null,
      startAt: body.startAt ?? event.start_at,
      progressionMode: body.progressionMode ?? event.progression_mode,
    };
    await c.env.DB.prepare(
      `UPDATE events SET name = ?, description = ?, start_at = ?, end_at = MAX(end_at, ?), progression_mode = ?, updated_at = ?
        WHERE id = ?`,
    )
      .bind(next.name, next.description, next.startAt, new Date(Date.parse(next.startAt) + 60_000).toISOString(), next.progressionMode, nowIso(), event.id)
      .run();
    // Rescheduled by hand: it's the new plan, not a delay.
    if (body.startAt && body.startAt !== event.start_at) await c.env.DB.prepare("UPDATE events SET delayed_from = NULL WHERE id = ?").bind(event.id).run();
    // Moves every item, and the end time, to follow the new start.
    await resyncSchedule(c, event.id);
    await afterPlanEdit(c, event);
    // For all services: the name, description and how it runs; each keeps its own start.
    if (forAll(c)) {
      for (const sib of await siblingsOf(c, event)) {
        if (sib.status !== "draft" && sib.status !== "review" && (next.name !== sib.name || next.description !== sib.description)) continue;
        await c.env.DB.prepare("UPDATE events SET name = ?, description = ?, progression_mode = ?, updated_at = ? WHERE id = ?")
          .bind(next.name, next.description, next.progressionMode, nowIso(), sib.id)
          .run();
        await afterPlanEdit(c, sib);
      }
    }
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  /**
   * Delete a draft, or a past event to take it off everyone's list. Admins and Planners only.
   * Nobody is told: a draft was never sent out, and a past event is over. Everything that
   * belongs to the event (its program, people, messages) goes with it.
   */
  .delete("/:eventId", async (c) => {
    const { event, canManage } = await loadEvent(c, c.req.param("eventId"));
    if (!canManage) fail(403, "Only Admins and Planners can delete events.");
    if (event.status !== "draft" && event.status !== "past") {
      fail(409, "Only drafts and past events can be deleted. To stop a live event, end it from the command centre.", { code: "event_not_deletable" });
    }
    await c.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(event.id).run();
    return c.json({ deleted: true });
  })

  // ── Stages ──

  .post("/:eventId/stages", json(stageFields), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const { name, venue } = c.req.valid("json");
    const max = await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM stages WHERE event_id = ?").bind(event.id).first<{ m: number }>();
    await c.env.DB.prepare("INSERT INTO stages (id, event_id, name, venue, sort_order) VALUES (?, ?, ?, ?, ?)")
      .bind(newId(), event.id, name, venue || null, (max?.m ?? -1) + 1)
      .run();
    await afterPlanEdit(c, event);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)), 201);
  })

  .patch("/:eventId/stages/:stageId", json(stageFields.partial()), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const body = c.req.valid("json");
    const res = await c.env.DB.prepare(
      "UPDATE stages SET name = COALESCE(?, name), venue = CASE WHEN ? THEN ? ELSE venue END, updated_at = ? WHERE id = ? AND event_id = ?",
    )
      .bind(body.name ?? null, body.venue !== undefined ? 1 : 0, body.venue || null, nowIso(), c.req.param("stageId"), event.id)
      .run();
    if (!res.meta.changes) fail(404, "Stage not found.");
    await afterPlanEdit(c, event);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  /** A stage can only be removed once it has no tasks, so nothing is deleted by accident. */
  .delete("/:eventId/stages/:stageId", async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const stageId = c.req.param("stageId");
    const used = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE stage_id = ?").bind(stageId).first<{ n: number }>();
    if (used && used.n > 0) {
      fail(409, `This stage still has ${used.n} task${used.n === 1 ? "" : "s"}. Move or delete them first.`, { code: "stage_in_use" });
    }
    const res = await c.env.DB.prepare("DELETE FROM stages WHERE id = ? AND event_id = ?").bind(stageId, event.id).run();
    if (!res.meta.changes) fail(404, "Stage not found.");
    await afterPlanEdit(c, event);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  // ── Participants (QR021) ──

  /** Add a team member, or a guest (e.g. a speaker without a Qrono account). */
  .post(
    "/:eventId/participants",
    json(
      z.union([
        z.object({ userId: z.string().min(1) }),
        z.object({
          guestName: z.string({ error: "Enter the guest's name." }).trim().min(1, { error: "Enter the guest's name." }).max(120),
          guestEmail: emailField,
        }),
      ], { error: "Choose a team member, or enter a guest's name and email." }),
    ),
    async (c) => {
      const { event } = await loadEditableEvent(c, c.req.param("eventId"));
      const body = c.req.valid("json");
      const id = newId();

      if ("userId" in body) {
        const member = await c.env.DB.prepare("SELECT 1 FROM team_memberships WHERE team_id = ? AND user_id = ? AND status = 'active'")
          .bind(event.team_id, body.userId)
          .first();
        if (!member) fail(400, "That person isn't on this team.");
        const exists = await c.env.DB.prepare("SELECT 1 FROM event_participants WHERE event_id = ? AND user_id = ?").bind(event.id, body.userId).first();
        if (exists) fail(409, "This person is already in the event.");
        await c.env.DB.prepare("INSERT INTO event_participants (id, event_id, user_id, response) VALUES (?, ?, ?, 'acknowledged')").bind(id, event.id, body.userId).run();
      } else {
        // A guest who already has an account on this team should be added as that member instead.
        const onTeam = await c.env.DB.prepare(
          `SELECT u.id FROM users u JOIN team_memberships m ON m.user_id = u.id
            WHERE u.email = ? AND m.team_id = ? AND m.status = 'active'`,
        )
          .bind(body.guestEmail, event.team_id)
          .first();
        if (onTeam) fail(409, "This person is on your team. Add them as a team member instead.", { fields: { guestEmail: "This person is on your team. Add them from the team list." } });
        const exists = await c.env.DB.prepare("SELECT 1 FROM event_participants WHERE event_id = ? AND guest_email = ?").bind(event.id, body.guestEmail).first();
        if (exists) fail(409, "This guest is already in the event.", { fields: { guestEmail: "This guest is already in the event." } });
        await c.env.DB.prepare("INSERT INTO event_participants (id, event_id, guest_name, guest_email, response) VALUES (?, ?, ?, ?, 'acknowledged')")
          .bind(id, event.id, body.guestName, body.guestEmail)
          .run();
      }
      await afterPlanEdit(c, event);
      return c.json({ participantId: id, ...(await eventDetail(c, await loadEvent(c, event.id))) }, 201);
    },
  )

  /** Take someone out of the event (and off all its tasks). */
  .delete("/:eventId/participants/:participantId", async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const res = await c.env.DB.prepare("DELETE FROM event_participants WHERE id = ? AND event_id = ?").bind(c.req.param("participantId"), event.id).run();
    if (!res.meta.changes) fail(404, "Participant not found.");
    await afterPlanEdit(c, event);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  // ── Tasks ──

  /** Add a task to the end of the agenda. */
  .post("/:eventId/tasks", json(taskFields), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const body = c.req.valid("json");
    await checkStage(c, event.id, body.stageId ?? null);
    const length = body.durationMinutes ?? null;
    if (length === null) requireLengthOnPublished(event);
    const assignees = body.who ? await resolveWho(c, event, body.who) : await checkAssignees(c, event.id, body.assigneeIds ?? []);
    const max = await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM tasks WHERE event_id = ?").bind(event.id).first<{ m: number }>();
    const id = newId();
    // Added for every service in a group: the copies share a link.
    const siblings = forAll(c) ? await siblingsOf(c, event) : [];
    const linkKey = event.service_group_id && forAll(c) ? newId() : null;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO tasks (id, event_id, stage_id, title, description, sort_order, planned_start_at, duration_minutes, duration_set, link_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, event.id, body.stageId ?? null, body.title, body.description || null, (max?.m ?? -1) + 1, event.start_at, length ?? PLACEHOLDER_LENGTH, length === null ? 0 : 1, linkKey),
      ...assignmentStatements(c, id, assignees),
    ]);
    await resyncSchedule(c, event.id);
    await afterPlanEdit(c, event);
    if (linkKey && siblings.length) {
      const people = await portableWho(c, id);
      for (const sib of siblings) {
        if (length === null && sib.status !== "draft") continue;
        const sibAssignees = await placePortable(c, sib, people);
        const sibMax = await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM tasks WHERE event_id = ?").bind(sib.id).first<{ m: number }>();
        const sibTask = newId();
        await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT INTO tasks (id, event_id, stage_id, title, description, sort_order, planned_start_at, duration_minutes, duration_set, link_key)
             VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(sibTask, sib.id, body.title, body.description || null, (sibMax?.m ?? -1) + 1, sib.start_at, length ?? PLACEHOLDER_LENGTH, length === null ? 0 : 1, linkKey),
          ...assignmentStatements(c, sibTask, sibAssignees),
        ]);
        await resyncSchedule(c, sib.id);
        await afterPlanEdit(c, sib);
      }
    }
    return c.json({ taskId: id, ...(await eventDetail(c, await loadEvent(c, event.id))) }, 201);
  })

  .patch("/:eventId/tasks/:taskId", json(taskFields.partial()), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const taskId = c.req.param("taskId");
    const task = await c.env.DB.prepare("SELECT id, status, link_key, own_fields FROM tasks WHERE id = ? AND event_id = ?")
      .bind(taskId, event.id)
      .first<{ id: string; status: string; link_key: string | null; own_fields: string | null }>();
    if (!task) fail(404, "Task not found.");
    if (task.status === "done" || task.status === "skipped") fail(409, "This task has already happened, so it can't be changed.", { code: "task_finished" });
    const body = c.req.valid("json");
    if (body.stageId !== undefined) await checkStage(c, event.id, body.stageId);
    // null clears the length (drafts only); a number sets it; left out, it stays.
    if (body.durationMinutes === null) requireLengthOnPublished(event);

    const statements = [
      c.env.DB.prepare(
        `UPDATE tasks SET
           title = COALESCE(?, title),
           description = CASE WHEN ? THEN ? ELSE description END,
           stage_id = CASE WHEN ? THEN ? ELSE stage_id END,
           duration_minutes = COALESCE(?, duration_minutes),
           duration_set = CASE WHEN ? THEN ? ELSE duration_set END,
           updated_at = ?
         WHERE id = ?`,
      ).bind(
        body.title ?? null,
        body.description !== undefined ? 1 : 0,
        body.description || null,
        body.stageId !== undefined ? 1 : 0,
        body.stageId ?? null,
        body.durationMinutes ?? null,
        body.durationMinutes !== undefined ? 1 : 0,
        body.durationMinutes === null ? 0 : 1,
        nowIso(),
        taskId,
      ),
    ];
    if (body.who !== undefined || body.assigneeIds !== undefined) {
      const assignees = body.who ? await resolveWho(c, event, body.who) : await checkAssignees(c, event.id, body.assigneeIds!);
      statements.push(c.env.DB.prepare("DELETE FROM task_assignments WHERE task_id = ?").bind(taskId), ...assignmentStatements(c, taskId, assignees));
    }
    const changed = changedFields(body);
    if (task!.link_key && !forAll(c) && changed.length) {
      // Changed for this service only: changes for all services leave these alone from now on.
      const own = new Set([...parseOwn(task!.own_fields), ...changed]);
      statements.push(c.env.DB.prepare("UPDATE tasks SET own_fields = ? WHERE id = ?").bind(JSON.stringify([...own]), taskId));
    }
    await c.env.DB.batch(statements);
    await resyncSchedule(c, event.id);
    await afterPlanEdit(c, event);
    if (task!.link_key && forAll(c)) await patchSiblings(c, event, taskId, task!.link_key, body);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  .delete("/:eventId/tasks/:taskId", async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const linked = await c.env.DB.prepare("SELECT link_key FROM tasks WHERE id = ? AND event_id = ?").bind(c.req.param("taskId"), event.id).first<{ link_key: string | null }>();
    const res = await c.env.DB.prepare("DELETE FROM tasks WHERE id = ? AND event_id = ? AND status = 'upcoming'").bind(c.req.param("taskId"), event.id).run();
    if (!res.meta.changes) {
      const exists = await c.env.DB.prepare("SELECT 1 FROM tasks WHERE id = ? AND event_id = ?").bind(c.req.param("taskId"), event.id).first();
      if (exists) fail(409, "This task has already started, so it can't be deleted.", { code: "task_started" });
      fail(404, "Task not found.");
    }
    await resyncSchedule(c, event.id);
    await afterPlanEdit(c, event);
    if (linked?.link_key && forAll(c)) {
      for (const sib of await siblingsOf(c, event)) {
        const gone = await c.env.DB.prepare("DELETE FROM tasks WHERE event_id = ? AND link_key = ? AND status = 'upcoming'").bind(sib.id, linked.link_key).run();
        if (!gone.meta.changes) continue;
        await resyncSchedule(c, sib.id);
        await afterPlanEdit(c, sib);
      }
    }
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  })

  /**
   * Start an empty agenda from a template: a copy of one of the team's previous
   * programs. Copies each item's What and Duration; Who is chosen fresh.
   */
  .post("/:eventId/copy-from", json(z.object({ sourceEventId: z.string().min(1) })), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const { sourceEventId } = c.req.valid("json");
    const db = c.env.DB;
    const source = await db.prepare("SELECT id, team_id, status FROM events WHERE id = ?").bind(sourceEventId).first<{ id: string; team_id: string; status: string }>();
    // Only the same team's programs: nothing is shared between organisations.
    if (!source || source.team_id !== event.team_id || source.id === event.id) fail(404, "Template not found.");
    const existing = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE event_id = ?").bind(event.id).first<{ n: number }>();
    if (existing && existing.n > 0) fail(409, "Templates can only be used on an empty agenda.", { code: "agenda_not_empty" });
    const { results } = await db
      .prepare("SELECT title, description, duration_minutes, duration_set FROM tasks WHERE event_id = ? ORDER BY sort_order, created_at")
      .bind(source.id)
      .all<{ title: string; description: string | null; duration_minutes: number; duration_set: number }>();
    if (results.length === 0) fail(409, "That program has no agenda items to copy.");
    // For all services in a group: each empty one gets the same items, linked.
    const targets = [event, ...(forAll(c) ? await siblingsOf(c, event) : [])];
    const keys = results.map(() => (event.service_group_id && forAll(c) ? newId() : null));
    for (const target of targets) {
      if (target.id !== event.id) {
        const has = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE event_id = ?").bind(target.id).first<{ n: number }>();
        if (has && has.n > 0) continue;
      }
      await db.batch(
        results.map((t, i) =>
          db
            .prepare(
              `INSERT INTO tasks (id, event_id, stage_id, title, description, sort_order, planned_start_at, duration_minutes, duration_set, link_key)
               VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(newId(), target.id, t.title, t.description, i, target.start_at, t.duration_minutes, t.duration_set, keys[i]),
        ),
      );
      await resyncSchedule(c, target.id);
      await afterPlanEdit(c, target);
    }
    return c.json(await eventDetail(c, await loadEvent(c, event.id)), 201);
  })

  /** Reorder the agenda. Send every task ID in the new order. */
  .put("/:eventId/tasks/order", json(z.object({ taskIds: z.array(z.string()).max(500) })), async (c) => {
    const { event } = await loadEditableEvent(c, c.req.param("eventId"));
    const { taskIds } = c.req.valid("json");
    const { results } = await c.env.DB.prepare("SELECT id, status FROM tasks WHERE event_id = ? ORDER BY sort_order, created_at")
      .bind(event.id)
      .all<{ id: string; status: string }>();
    const current = new Set(results.map((r) => r.id));
    // Tasks that have started or finished stay where they are.
    const fixed = results.filter((r) => r.status !== "upcoming").map((r) => r.id);
    if (fixed.some((id, i) => taskIds[i] !== id)) {
      fail(409, "Tasks that have already started can't be moved.", { code: "task_started" });
    }
    if (taskIds.length !== current.size || new Set(taskIds).size !== taskIds.length || taskIds.some((id) => !current.has(id))) {
      fail(400, "The agenda changed while you were editing. Reload and try again.", { code: "order_mismatch" });
    }
    await c.env.DB.batch(taskIds.map((id, i) => c.env.DB.prepare("UPDATE tasks SET sort_order = ? WHERE id = ?").bind(i, id)));
    await resyncSchedule(c, event.id);
    await afterPlanEdit(c, event);
    if (forAll(c)) await reorderSiblings(c, event);
    return c.json(await eventDetail(c, await loadEvent(c, event.id)));
  });

// ───────────── Helpers ─────────────

/** What duration_minutes holds for an item with no length yet (the schedule ignores it). */
const PLACEHOLDER_LENGTH = 5;

/** Only a draft can have items without a length: people on a published program are told its times. */
function requireLengthOnPublished(event: EventRow): void {
  if (event.status !== "draft") fail(400, "Please check the highlighted fields.", { fields: { durationMinutes: "Choose a duration." } });
}

/**
 * After a change to an approved or live event: refresh every screen now, and
 * email the people affected 2 minutes after the last change (batched).
 */
async function afterPlanEdit(c: Ctx, event: EventRow): Promise<void> {
  // A draft or a program in review: refresh the other editors' and approvers' screens. Nobody else is told.
  if (event.status === "draft" || event.status === "review") {
    const me = c.get("user");
    const room = c.env.LIVE_EVENT.get(c.env.LIVE_EVENT.idFromName(event.id));
    const notice = room.fetch("https://live/plan-edited", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Qrono-Event": event.id },
      body: JSON.stringify({ userId: me?.id ?? null, name: me ? `${me.firstName} ${me.lastName}` : null }),
    });
    // Not worth failing the edit over: the other screens also check every minute.
    inBackground(c, notice);
    return;
  }
  if (!isPublished(event.status)) return;
  await markChanged(c.env.DB, event.id);
  await liveCommand(c, event.id, "edited", c.get("user")?.id ?? null);
}

type Ctx = Parameters<typeof loadEvent>[0];

async function checkStage(c: Ctx, eventId: string, stageId: string | null): Promise<void> {
  if (stageId === null) return;
  const stage = await c.env.DB.prepare("SELECT 1 FROM stages WHERE id = ? AND event_id = ?").bind(stageId, eventId).first();
  if (!stage) fail(400, "Please check the highlighted fields.", { fields: { stageId: "Choose a stage from this event." } });
}

/** Assignees must be participants of this event; order is kept as the roll-call order. */
async function checkAssignees(c: Ctx, eventId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const { results } = await c.env.DB.prepare(`SELECT id FROM event_participants WHERE event_id = ? AND id IN (${placeholders})`)
    .bind(eventId, ...unique)
    .all<{ id: string }>();
  if (results.length !== unique.length) {
    fail(400, "Please check the highlighted fields.", { fields: { assigneeIds: "Only people added to this event can be assigned." } });
  }
  return unique;
}

type WhoRef = { participantId: string } | { userId: string } | { contactId: string };

/**
 * Turns "who" (people from the team's list) into this event's participants, adding
 * them to the event when they aren't on it yet. Order is kept as the roll-call order.
 */
async function resolveWho(c: Ctx, event: EventRow, who: WhoRef[]): Promise<string[]> {
  const db = c.env.DB;
  const ids: string[] = [];
  const bad = (msg: string): never => fail(400, "Please check the highlighted fields.", { fields: { who: msg } });

  const placeForUser = async (userId: string): Promise<string> => {
    const member = await db.prepare("SELECT 1 FROM team_memberships WHERE team_id = ? AND user_id = ? AND status = 'active'").bind(event.team_id, userId).first();
    if (!member) bad("Choose people from your team's list.");
    const existing = await db.prepare("SELECT id FROM event_participants WHERE event_id = ? AND user_id = ?").bind(event.id, userId).first<{ id: string }>();
    if (existing) return existing.id;
    const id = newId();
    await db.prepare("INSERT INTO event_participants (id, event_id, user_id, response) VALUES (?, ?, ?, 'acknowledged')").bind(id, event.id, userId).run();
    return id;
  };

  for (const ref of who) {
    if ("participantId" in ref) {
      const p = await db.prepare("SELECT id FROM event_participants WHERE id = ? AND event_id = ?").bind(ref.participantId, event.id).first<{ id: string }>();
      if (!p) bad("Choose people from your team's list.");
      ids.push(p!.id);
    } else if ("userId" in ref) {
      ids.push(await placeForUser(ref.userId));
    } else {
      const contact = await db
        .prepare("SELECT id, name, email FROM team_contacts WHERE id = ? AND team_id = ?")
        .bind(ref.contactId, event.team_id)
        .first<{ id: string; name: string; email: string | null }>();
      if (!contact) bad("Choose people from your team's list.");
      // Already on the team under this email? Use the member.
      if (contact!.email) {
        const member = await db
          .prepare("SELECT u.id FROM team_memberships m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? AND m.status = 'active' AND u.email = ?")
          .bind(event.team_id, contact!.email)
          .first<{ id: string }>();
        if (member) {
          ids.push(await placeForUser(member.id));
          continue;
        }
      }
      // No email is fine, even after approval: the Planner knows who's taking part. Without one,
      // they simply aren't sent the program.
      const existing = await db
        .prepare("SELECT id FROM event_participants WHERE event_id = ? AND (contact_id = ? OR (user_id IS NULL AND ? <> '' AND guest_email = ?))")
        .bind(event.id, contact!.id, contact!.email ?? "", contact!.email ?? "")
        .first<{ id: string }>();
      if (existing) {
        await db.prepare("UPDATE event_participants SET contact_id = ? WHERE id = ?").bind(contact!.id, existing.id).run();
        ids.push(existing.id);
        continue;
      }
      const id = newId();
      await db
        .prepare("INSERT INTO event_participants (id, event_id, guest_name, guest_email, contact_id, response) VALUES (?, ?, ?, ?, ?, 'acknowledged')")
        .bind(id, event.id, contact!.name, contact!.email ?? "", contact!.id)
        .run();
      ids.push(id);
    }
  }
  return [...new Set(ids)];
}

function assignmentStatements(c: Ctx, taskId: string, participantIds: string[]) {
  return participantIds.map((pid, i) =>
    c.env.DB.prepare("INSERT INTO task_assignments (task_id, participant_id, roll_call_order) VALUES (?, ?, ?)").bind(taskId, pid, i),
  );
}


// ───────────── Services planned together ─────────────
//
// Several services on one day (7:00, 9:00 and 11:00) are separate events sharing a
// service_group_id. Editing with ?for=all changes every service; each part has a link_key
// shared by its copies. Editing one service alone records what it changed (own_fields),
// and later changes for all services leave those alone.

/** Whether this edit is for every service in the group. */
const forAll = (c: Ctx) => c.req.query("for") === "all";

type OwnField = "title" | "description" | "duration" | "who";
function parseOwn(raw: string | null): OwnField[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is OwnField => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function changedFields(body: Partial<z.infer<typeof taskFields>>): OwnField[] {
  const out: OwnField[] = [];
  if (body.title !== undefined) out.push("title");
  if (body.description !== undefined) out.push("description");
  if (body.durationMinutes !== undefined) out.push("duration");
  if (body.who !== undefined || body.assigneeIds !== undefined) out.push("who");
  return out;
}

/** The other services in this event's group that can still be changed, earliest first. */
async function siblingsOf(c: Ctx, event: EventRow): Promise<EventRow[]> {
  if (!event.service_group_id) return [];
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM events WHERE service_group_id = ? AND id <> ? AND team_id = ? AND status NOT IN ('live', 'past') ORDER BY start_at",
  )
    .bind(event.service_group_id, event.id, event.team_id)
    .all<EventRow>();
  return results;
}

type Portable = WhoRef | { guest: { name: string; email: string | null } };

/** Who runs a task, in a form that can be placed on another service. */
async function portableWho(c: Ctx, taskId: string): Promise<Portable[]> {
  const { results } = await c.env.DB.prepare(
    `SELECT p.user_id, p.contact_id, p.guest_name, p.guest_email
       FROM task_assignments a JOIN event_participants p ON p.id = a.participant_id
      WHERE a.task_id = ? ORDER BY a.roll_call_order`,
  )
    .bind(taskId)
    .all<{ user_id: string | null; contact_id: string | null; guest_name: string | null; guest_email: string | null }>();
  return results.map((p) =>
    p.user_id ? { userId: p.user_id } : p.contact_id ? { contactId: p.contact_id } : { guest: { name: p.guest_name ?? "Guest", email: p.guest_email || null } },
  );
}

/** Places those people on another service, adding them to it where needed. */
async function placePortable(c: Ctx, event: EventRow, people: Portable[]): Promise<string[]> {
  const ids: string[] = [];
  for (const ref of people) {
    if (!("guest" in ref)) {
      ids.push(...(await resolveWho(c, event, [ref])));
      continue;
    }
    const existing = await c.env.DB.prepare(
      "SELECT id FROM event_participants WHERE event_id = ? AND user_id IS NULL AND ((? <> '' AND guest_email = ?) OR (? = '' AND guest_name = ?))",
    )
      .bind(event.id, ref.guest.email ?? "", ref.guest.email ?? "", ref.guest.email ?? "", ref.guest.name)
      .first<{ id: string }>();
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    const id = newId();
    await c.env.DB.prepare("INSERT INTO event_participants (id, event_id, guest_name, guest_email, response) VALUES (?, ?, ?, ?, 'acknowledged')")
      .bind(id, event.id, ref.guest.name, ref.guest.email ?? "")
      .run();
    ids.push(id);
  }
  return [...new Set(ids)];
}

/** A change for all services: copy it to each service's linked part, except what that service changed for itself. */
async function patchSiblings(c: Ctx, event: EventRow, taskId: string, linkKey: string, body: Partial<z.infer<typeof taskFields>>) {
  const db = c.env.DB;
  const changed = changedFields(body);
  if (!changed.length) return;
  const source = await db.prepare("SELECT title, description, duration_minutes, duration_set FROM tasks WHERE id = ?").bind(taskId).first<{
    title: string;
    description: string | null;
    duration_minutes: number;
    duration_set: number;
  }>();
  if (!source) return;
  const people = changed.includes("who") ? await portableWho(c, taskId) : [];
  for (const sib of await siblingsOf(c, event)) {
    const t = await db
      .prepare("SELECT id, status, own_fields FROM tasks WHERE event_id = ? AND link_key = ?")
      .bind(sib.id, linkKey)
      .first<{ id: string; status: string; own_fields: string | null }>();
    if (!t || t.status !== "upcoming") continue;
    const own = new Set(parseOwn(t.own_fields));
    const apply = changed.filter((f) => !own.has(f));
    if (!apply.length) continue;
    // A published service can't lose an item's length.
    if (apply.includes("duration") && !source.duration_set && sib.status !== "draft") continue;
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE tasks SET
             title = CASE WHEN ? THEN ? ELSE title END,
             description = CASE WHEN ? THEN ? ELSE description END,
             duration_minutes = CASE WHEN ? THEN ? ELSE duration_minutes END,
             duration_set = CASE WHEN ? THEN ? ELSE duration_set END,
             updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          apply.includes("title") ? 1 : 0,
          source.title,
          apply.includes("description") ? 1 : 0,
          source.description,
          apply.includes("duration") ? 1 : 0,
          source.duration_minutes,
          apply.includes("duration") ? 1 : 0,
          source.duration_set,
          nowIso(),
          t.id,
        ),
    ];
    if (apply.includes("who")) {
      const ids = await placePortable(c, sib, people);
      statements.push(db.prepare("DELETE FROM task_assignments WHERE task_id = ?").bind(t.id), ...assignmentStatements(c, t.id, ids));
    }
    await db.batch(statements);
    await resyncSchedule(c, sib.id);
    await afterPlanEdit(c, sib);
  }
}

/**
 * After reordering for all services: each service's linked parts follow the new order.
 * A part only one service has stays right after the part it followed.
 */
async function reorderSiblings(c: Ctx, event: EventRow) {
  const db = c.env.DB;
  const { results: source } = await db
    .prepare("SELECT link_key FROM tasks WHERE event_id = ? AND link_key IS NOT NULL ORDER BY sort_order, created_at")
    .bind(event.id)
    .all<{ link_key: string }>();
  const order = source.map((r) => r.link_key);
  for (const sib of await siblingsOf(c, event)) {
    const { results } = await db
      .prepare("SELECT id, link_key, status FROM tasks WHERE event_id = ? ORDER BY sort_order, created_at")
      .bind(sib.id)
      .all<{ id: string; link_key: string | null; status: string }>();
    if (results.some((t) => t.status !== "upcoming")) continue;
    const head: string[] = [];
    const after = new Map<string, string[]>();
    let last: string | null = null;
    for (const t of results) {
      if (t.link_key) {
        last = t.link_key;
        after.set(t.link_key, [t.id]);
      } else if (last) after.get(last)!.push(t.id);
      else head.push(t.id);
    }
    const known = order.filter((k) => after.has(k));
    const rest = [...after.keys()].filter((k) => !order.includes(k));
    const ids = [...head, ...[...known, ...rest].flatMap((k) => after.get(k)!)];
    await db.batch(ids.map((id, i) => db.prepare("UPDATE tasks SET sort_order = ? WHERE id = ?").bind(i, id)));
    await resyncSchedule(c, sib.id);
    await afterPlanEdit(c, sib);
  }
}
