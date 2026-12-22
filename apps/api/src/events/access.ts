import type { Context } from "hono";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { MANAGERS, type Role } from "../teams/permissions";
import { assertTeamCanPlan } from "../billing/state";

export type EventStatus = "draft" | "review" | "approved" | "live" | "past";

export interface EventRow {
  id: string;
  team_id: string;
  name: string;
  description: string | null;
  start_at: string;
  end_at: string;
  timezone: string;
  status: EventStatus;
  progression_mode: "auto" | "manual";
  /** The start before any delay (null if never delayed). */
  delayed_from?: string | null;
  /** The regular service it was planned from, if any. */
  regular_service_id?: string | null;
  /** Services on one day planned as one program share this. */
  service_group_id?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventAccess {
  event: EventRow;
  role: Role;
  canManage: boolean;
}

/**
 * Loads an event the signed-in user may see:
 *  - Admins and Planners of its team see every event.
 *  - Members see events they're a participant in, and the team's approved, live and past
 *    events (to follow along and use the event chat). Drafts and reviews stay with the planners.
 * Anyone else gets 404, so event IDs can't be probed.
 */
export async function loadEvent(c: Context<AppEnv>, eventId: string): Promise<EventAccess> {
  const user = c.get("user");
  if (!user) fail(401, "Please log in.");

  const row = await c.env.DB.prepare(
    `SELECT e.*, m.role AS my_role,
            EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id = e.id AND p.user_id = ?) AS is_participant
       FROM events e
       JOIN team_memberships m ON m.team_id = e.team_id AND m.user_id = ? AND m.status = 'active'
      WHERE e.id = ?`,
  )
    .bind(user.id, user.id, eventId)
    .first<EventRow & { my_role: Role; is_participant: number }>();

  if (!row) fail(404, "Event not found.");
  const canManage = MANAGERS.includes(row.my_role);
  const open = row.status === "approved" || row.status === "live" || row.status === "past";
  if (!canManage && !row.is_participant && !open) fail(404, "Event not found.");

  const { my_role, is_participant: _p, ...event } = row;
  return { event, role: my_role, canManage };
}

/**
 * For changes to the plan (QR020): Admins/Planners only. Drafts, programs in
 * review (the approver approves what's there), approved and live events can be
 * edited; changes to approved/live events reach the people affected. Past
 * events are final.
 */
export async function loadEditableEvent(c: Context<AppEnv>, eventId: string): Promise<EventAccess> {
  const access = await loadEvent(c, eventId);
  if (!access.canManage) fail(403, "Only Admins and Planners can edit events.");
  if (access.event.status === "past") fail(409, "This event has ended, so it can't be changed.", { code: "event_past" });
  // A read-only team can't change its plans (PRD §11.2), but an event already live can still be run.
  if (access.event.status !== "live") await assertTeamCanPlan(c, access.event.team_id);
  return access;
}

/** Whether edits to this event must be announced to the people affected. */
export const isPublished = (status: EventStatus) => status === "approved" || status === "live";
