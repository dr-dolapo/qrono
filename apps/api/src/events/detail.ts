import type { Context } from "hono";
import type { AppEnv } from "../env";
import type { EventAccess } from "./access";
import { loadTeam } from "../teams/settings";
import { buildSchedule } from "./schedule";
import { guestLinkExpiry } from "../live/engine";

interface StageRow {
  id: string;
  name: string;
  venue: string | null;
  sort_order: number;
}
interface TaskRow {
  id: string;
  stage_id: string | null;
  title: string;
  description: string | null;
  sort_order: number;
  duration_minutes: number;
  /** 0: no length yet (a draft item that's just a title). */
  duration_set: number;
  status: string;
  link_key: string | null;
  own_fields: string | null;
}
interface ParticipantRow {
  id: string;
  user_id: string | null;
  guest_name: string | null;
  guest_email: string | null;
  contact_id: string | null;
  response: string;
  decline_reason: string | null;
  responded_at: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}
interface ApproverRow {
  user_id: string;
  first_name: string;
  last_name: string;
  approved_at: string | null;
}
interface AssignmentRow {
  task_id: string;
  participant_id: string;
  roll_call_order: number;
}

/** An item's length for the schedule: one with no length yet takes no time. */
const lengthOf = (t: { duration_minutes: number; duration_set: number }) => (t.duration_set ? t.duration_minutes : 0);

async function loadAgenda(c: Context<AppEnv>, eventId: string) {
  const db = c.env.DB;
  const [stages, tasks] = await Promise.all([
    db.prepare("SELECT id, name, venue, sort_order FROM stages WHERE event_id = ? ORDER BY sort_order, created_at").bind(eventId).all<StageRow>(),
    db.prepare(
      "SELECT id, stage_id, title, description, sort_order, duration_minutes, duration_set, status, link_key, own_fields FROM tasks WHERE event_id = ? ORDER BY sort_order, created_at",
    )
      .bind(eventId)
      .all<TaskRow>(),
  ]);
  return { stages: stages.results, tasks: tasks.results };
}

/**
 * Recomputes every task's planned start time after the agenda or the event
 * times change, and stores it (the live room and reports read it later).
 */
export async function resyncSchedule(c: Context<AppEnv>, eventId: string): Promise<void> {
  const db = c.env.DB;
  const event = await db.prepare("SELECT start_at, end_at, status FROM events WHERE id = ?")
    .bind(eventId)
    .first<{ start_at: string; end_at: string; status: string }>();
  if (!event) return;
  const { tasks } = await loadAgenda(c, eventId);
  const schedule = buildSchedule(
    event.start_at,
    event.end_at,
    tasks.map((t) => ({ id: t.id, stageId: t.stage_id, durationMinutes: lengthOf(t) })),
  );
  // An event ends when its agenda does. With nothing timed on it yet (no items, or only items
  // without a length), a minute after it starts.
  const endsAt = Date.parse(schedule.endsAt) > Date.parse(event.start_at) ? schedule.endsAt : new Date(Date.parse(event.start_at) + 60_000).toISOString();
  const statements = schedule.tasks.map((t) => db.prepare("UPDATE tasks SET planned_start_at = ? WHERE id = ?").bind(t.startAt, t.id));
  if (endsAt !== event.end_at) statements.push(db.prepare("UPDATE events SET end_at = ? WHERE id = ?").bind(endsAt, eventId));
  if (event.status === "approved" || event.status === "live") {
    // Guests' links last as long as the event could (ending it closes them). Checked every time,
    // not only when the end moves here: a delay moves the end before this runs.
    statements.push(
      db.prepare(
        `UPDATE guest_access_links SET expires_at = ?
          WHERE revoked_at IS NULL AND expires_at <> ? AND participant_id IN (SELECT id FROM event_participants WHERE event_id = ?)`,
      ).bind(guestLinkExpiry(endsAt), guestLinkExpiry(endsAt), eventId),
    );
  }
  if (statements.length) await db.batch(statements);
}

/** Everything the event editor and viewers need, with computed times. */
export async function eventDetail(c: Context<AppEnv>, access: EventAccess) {
  const { event } = access;
  const db = c.env.DB;
  const me = c.get("user")!;
  const [{ stages, tasks }, participants, assignments, approvers] = await Promise.all([
    loadAgenda(c, event.id),
    db.prepare(
      `SELECT p.id, p.user_id, p.guest_name, p.guest_email, p.contact_id, p.response, p.decline_reason, p.responded_at,
              u.first_name, u.last_name, u.email
         FROM event_participants p LEFT JOIN users u ON u.id = p.user_id
        WHERE p.event_id = ?
        ORDER BY COALESCE(u.first_name, p.guest_name), p.created_at`,
    )
      .bind(event.id)
      .all<ParticipantRow>(),
    db.prepare(
      `SELECT a.task_id, a.participant_id, a.roll_call_order
         FROM task_assignments a JOIN tasks t ON t.id = a.task_id
        WHERE t.event_id = ?
        ORDER BY a.roll_call_order`,
    )
      .bind(event.id)
      .all<AssignmentRow>(),
    db.prepare(
      `SELECT a.user_id, u.first_name, u.last_name, a.approved_at
         FROM event_approvers a JOIN users u ON u.id = a.user_id
        WHERE a.event_id = ? ORDER BY u.first_name`,
    )
      .bind(event.id)
      .all<ApproverRow>(),
  ]);
  const myParticipant = participants.results.find((p) => p.user_id === me.id) ?? null;
  const iAmChosenApprover = approvers.results.some((a) => a.user_id === me.id);
  const team = (await loadTeam(db, event.team_id))!;
  // Once it's over: when it actually ended (the last item finishing, or "End event early").
  const ended =
    event.status === "past"
      ? await db
          .prepare("SELECT MAX(t.actual_end_at) AS last, e.ended_early_at AS early FROM events e LEFT JOIN tasks t ON t.event_id = e.id WHERE e.id = ? GROUP BY e.id")
          .bind(event.id)
          .first<{ last: string | null; early: string | null }>()
      : null;
  const endedAt = [ended?.last, ended?.early].filter((x): x is string => !!x).sort().at(-1) ?? null;
  const requireApproval = team.require_approval === 1;
  // Who sent it for review, for the "can't approve your own" rule.
  const submittedBy =
    event.status === "review"
      ? ((
          await db
            .prepare("SELECT changed_by FROM event_status_changes WHERE event_id = ? AND to_status = 'review' ORDER BY changed_at DESC, rowid DESC LIMIT 1")
            .bind(event.id)
            .first<{ changed_by: string | null }>()
        )?.changed_by ?? null)
      : null;
  const selfBlocked = team.allow_self_approval !== 1 && submittedBy === me.id;

  const schedule = buildSchedule(
    event.start_at,
    event.end_at,
    tasks.map((t) => ({ id: t.id, stageId: t.stage_id, durationMinutes: lengthOf(t) })),
  );
  const times = new Map(schedule.tasks.map((t) => [t.id, t]));
  const assigneesByTask = new Map<string, string[]>();
  for (const a of assignments.results) {
    assigneesByTask.set(a.task_id, [...(assigneesByTask.get(a.task_id) ?? []), a.participant_id]);
  }

  const group = await serviceGroup(db, event);

  return {
    event: {
      id: event.id,
      teamId: event.team_id,
      name: event.name,
      description: event.description,
      startAt: event.start_at,
      /** The planned start before any delay; null if it hasn't been delayed. */
      delayedFrom: event.delayed_from ?? null,
      endAt: event.end_at,
      timezone: event.timezone,
      status: event.status,
      progressionMode: event.progression_mode,
      createdAt: event.created_at,
      updatedAt: event.updated_at,
      regularServiceId: event.regular_service_id ?? null,
    },
    /**
     * Services on the same day planned as one program (7:00, 9:00, 11:00), earliest first.
     * differs: this service has something the others don't. Null for a single event.
     */
    group,
    /** Team settings that shape how this event is shown and run. */
    team: {
      name: team.name,
      clockFormat: team.clock_format,
      venue: team.default_venue,
      requireApproval,
      allowSelfApproval: team.allow_self_approval === 1,
      liveWarningMinutes: team.live_warning_minutes,
      liveShowNames: team.live_show_names === 1,
      submittedBy,
    },
    permissions: {
      canEdit: access.canManage && event.status !== "past",
      canManage: access.canManage,
      // Drafts, and past events (to take them off everyone's list).
      canDelete: access.canManage && (event.status === "draft" || event.status === "past"),
      canSubmit: requireApproval && access.canManage && event.status === "draft" && tasks.length > 0,
      /** When the team doesn't require approval, Admins and Planners publish drafts directly. */
      canPublish: !requireApproval && access.canManage && event.status === "draft" && tasks.length > 0,
      canWithdraw: access.canManage && event.status === "review",
      canApprove: event.status === "review" && iAmChosenApprover && access.role === "approver" && !selfBlocked,
      // Everyone on the program is taken to be attending; nobody is asked to confirm or decline.
      canRespond: false,
      canRunLive: access.canManage && (event.status === "approved" || event.status === "live"),
    },
    me: {
      userId: me.id,
      participant: myParticipant
        ? { id: myParticipant.id, response: myParticipant.response, declineReason: myParticipant.decline_reason }
        : null,
    },
    approvers: approvers.results.map((a) => ({ userId: a.user_id, name: `${a.first_name} ${a.last_name}`, approvedAt: a.approved_at })),
    stages: stages.map((s) => ({ id: s.id, name: s.name, venue: s.venue })),
    tasks: tasks.map((t) => ({
      id: t.id,
      stageId: t.stage_id,
      title: t.title,
      description: t.description,
      // Null: no length yet (drafts only).
      durationMinutes: t.duration_set ? t.duration_minutes : null,
      status: t.status,
      startAt: times.get(t.id)!.startAt,
      endAt: times.get(t.id)!.endAt,
      assigneeIds: assigneesByTask.get(t.id) ?? [],
      /** Shared by this part's copies in the other services of a group. */
      linkKey: t.link_key,
      /** What this service changed for itself: changes for all services leave these alone. */
      ownFields: parseOwnFields(t.own_fields),
    })),
    participants: participants.results.map((p) => ({
      id: p.id,
      kind: p.user_id ? ("member" as const) : ("guest" as const),
      userId: p.user_id,
      name: p.user_id ? `${p.first_name} ${p.last_name}` : p.guest_name!,
      // A guest without an email yet is stored with an empty one.
      email: p.user_id ? p.email! : p.guest_email || null,
      contactId: p.contact_id,
      response: p.response,
      declineReason: p.decline_reason,
      respondedAt: p.responded_at,
    })),
    schedule: { endsAt: schedule.endsAt, overrunMinutes: schedule.overrunMinutes, endedAt },
  };
}

function parseOwnFields(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The services in an event's group and which of them differ from the shared program. */
async function serviceGroup(db: D1Database, event: { id: string; service_group_id?: string | null }) {
  if (!event.service_group_id) return null;
  const { results } = await db
    .prepare(
      `SELECT e.id, e.start_at, e.status,
              (SELECT COUNT(*) FROM tasks t WHERE t.event_id = e.id AND (t.link_key IS NULL OR (t.own_fields IS NOT NULL AND t.own_fields <> '[]'))) AS own,
              (SELECT group_concat(t.link_key) FROM tasks t WHERE t.event_id = e.id AND t.link_key IS NOT NULL) AS keys
         FROM events e WHERE e.service_group_id = ? ORDER BY e.start_at`,
    )
    .bind(event.service_group_id)
    .all<{ id: string; start_at: string; status: string; own: number; keys: string | null }>();
  if (results.length < 2) return null;
  const sets = results.map((r) => new Set((r.keys ?? "").split(",").filter(Boolean)));
  const all = new Set(sets.flatMap((s) => [...s]));
  return {
    id: event.service_group_id,
    services: results.map((r, i) => ({
      eventId: r.id,
      startAt: r.start_at,
      status: r.status,
      // Its own parts or changes, or missing a part the others have.
      differs: r.own > 0 || sets[i]!.size < all.size,
    })),
  };
}
