/**
 * The mobile Inbox: what needs someone's attention, across all their teams.
 *
 * Most items come straight from what's waiting on them and leave once it's handled:
 *  - approve:<eventId>       a program waiting for my approval (Admins)
 *  - join:<membershipId>     someone waiting to be let in through the invite link (Admins and Planners)
 *  - confirm:<participantId> my part on an approved program, not yet confirmed
 *  - invite:<inviteId>       an invitation to join another team, sent to my email
 * The rest are notes about things that happened (a part changed, a program approved
 * or sent back), kept until opened or dismissed: note:<id>.
 */
import type { Env } from "./env";
import { newId } from "./ids";
import { pushInbox } from "./push";

export type InboxAction = "approve" | "open" | "let_in" | "decline_join" | "confirm" | "decline_part" | "join_team" | "decline_invite" | "dismiss";

export interface InboxItem {
  key: string;
  kind: "approve" | "join" | "confirm" | "invite" | "part_added" | "part_changed" | "part_removed" | "program_approved" | "program_returned" | "start_due" | "message_reported" | "eve_ready" | "support_access";
  teamId: string;
  teamName: string;
  eventId: string | null;
  title: string;
  body: string;
  at: string;
  unread: boolean;
  actions: InboxAction[];
  /** What the quick buttons act on. */
  ref: { membershipId?: string; participantId?: string; inviteId?: string; noteId?: string; taskId?: string };
  /**
   * When this stops mattering, and why: it moves to Archived then. Null for things that don't
   * go out of date (someone asking to join, an invitation, a reported message).
   */
  until: { at: string; reason: UntilReason } | null;
}

/** "start": until the event starts. "end": until it ends. "resend": until the program is sent again, or the event starts. */
export type UntilReason = "start" | "end" | "resend";

interface EventTimes {
  start_at: string | null;
  end_at: string | null;
  status: string | null;
}

/**
 * When a note stops mattering (PRD §8: Inbox notes go out of date). Returns null when it never
 * does, and `expired` when its moment has already passed.
 */
export function noteUntil(kind: NoteKind, ev: EventTimes, now: string): { at: string; reason: UntilReason; expired: boolean } | null {
  if (!ev.start_at || !ev.end_at || !ev.status) return null;
  const over = ev.status === "past" || ev.status === "cancelled";
  switch (kind) {
    case "start_due":
      // "Slide to start it": done once it's live, or once its end time has passed.
      return { at: ev.end_at, reason: "end", expired: over || ev.status === "live" || ev.end_at <= now };
    case "program_returned":
      // Back with the Planner: done once they send it again, or the event starts.
      return { at: ev.start_at, reason: "resend", expired: over || ev.status !== "draft" || ev.start_at <= now };
    case "part_added":
    case "part_changed":
    case "part_removed":
    case "program_approved":
    case "eve_ready":
      return { at: ev.start_at, reason: "start", expired: over || ev.status === "live" || ev.start_at <= now };
    default:
      return null;
  }
}

export type NoteKind = "part_added" | "part_changed" | "part_removed" | "program_approved" | "program_returned" | "start_due" | "message_reported" | "eve_ready" | "support_access";

/** Everything in someone's Inbox, newest first, with how many they haven't seen. */
export async function buildInbox(db: D1Database, user: { id: string; email: string }): Promise<{ items: InboxItem[]; unread: number }> {
  const now = new Date().toISOString();
  const [approvals, joins, invites, notes, seen] = await Promise.all([
    db
      .prepare(
        `SELECT e.id, e.name, e.start_at, t.id AS team_id, t.name AS team_name,
                (SELECT MAX(sc.changed_at) FROM event_status_changes sc WHERE sc.event_id = e.id AND sc.to_status = 'review') AS sent_at,
                (SELECT u.first_name || ' ' || u.last_name FROM event_status_changes sc JOIN users u ON u.id = sc.changed_by
                  WHERE sc.event_id = e.id AND sc.to_status = 'review' ORDER BY sc.changed_at DESC LIMIT 1) AS sent_by,
                (SELECT sc.changed_by FROM event_status_changes sc WHERE sc.event_id = e.id AND sc.to_status = 'review'
                  ORDER BY sc.changed_at DESC LIMIT 1) AS sent_by_id,
                t.allow_self_approval
           FROM events e
           JOIN teams t ON t.id = e.team_id
           JOIN event_approvers a ON a.event_id = e.id AND a.user_id = ? AND a.approved_at IS NULL
           JOIN team_memberships m ON m.team_id = e.team_id AND m.user_id = a.user_id AND m.status = 'active' AND m.role = 'approver'
          WHERE e.status = 'review' AND e.start_at > ?`,
      )
      .bind(user.id, now)
      .all<{ id: string; name: string; start_at: string; team_id: string; team_name: string; sent_at: string | null; sent_by: string | null; sent_by_id: string | null; allow_self_approval: number }>(),
    db
      .prepare(
        `SELECT p.id, p.created_at, u.first_name, u.last_name, u.email, t.id AS team_id, t.name AS team_name
           FROM team_memberships p
           JOIN users u ON u.id = p.user_id
           JOIN teams t ON t.id = p.team_id
           JOIN team_memberships me ON me.team_id = p.team_id AND me.user_id = ? AND me.status = 'active' AND me.role IN ('approver', 'admin')
          WHERE p.status = 'pending_vetting'`,
      )
      .bind(user.id)
      .all<{ id: string; created_at: string; first_name: string; last_name: string; email: string; team_id: string; team_name: string }>(),
    db
      .prepare(
        `SELECT i.id, i.role, i.created_at, t.id AS team_id, t.name AS team_name, u.first_name || ' ' || u.last_name AS invited_by
           FROM team_invites i
           JOIN teams t ON t.id = i.team_id
           JOIN users u ON u.id = i.created_by
          WHERE i.channel = 'email' AND i.status = 'pending' AND i.expires_at > ? AND lower(i.recipient) = lower(?)
            AND NOT EXISTS (SELECT 1 FROM team_memberships m JOIN users me ON me.id = m.user_id
                             WHERE m.team_id = i.team_id AND lower(me.email) = lower(?) AND m.status = 'active')`,
      )
      .bind(now, user.email, user.email)
      .all<{ id: string; role: string; created_at: string; team_id: string; team_name: string; invited_by: string }>(),
    db
      .prepare(
        `SELECT n.id, n.kind, n.title, n.body, n.created_at, n.event_id, n.task_id, t.id AS team_id, t.name AS team_name,
                e.start_at, e.end_at, e.status
           FROM inbox_notes n JOIN teams t ON t.id = n.team_id LEFT JOIN events e ON e.id = n.event_id
          WHERE n.user_id = ? AND n.done_at IS NULL AND n.kind <> 'comment' -- comments were removed; older notes stay hidden
          ORDER BY n.created_at DESC LIMIT 100`,
      )
      .bind(user.id)
      .all<{ id: string; kind: NoteKind; title: string; body: string; created_at: string; event_id: string | null; task_id: string | null; team_id: string; team_name: string } & EventTimes>(),
    db.prepare("SELECT key FROM inbox_seen WHERE user_id = ?").bind(user.id).all<{ key: string }>(),
  ]);

  // Notes whose moment has passed leave the Inbox for Archived, marked "expired".
  const live: typeof notes.results = [];
  const expired: typeof notes.results = [];
  for (const n of notes.results) (noteUntil(n.kind, n, now)?.expired ? expired : live).push(n);
  if (expired.length) await expireNotes(db, user.id, expired, now);

  const seenKeys = new Set(seen.results.map((r) => r.key));
  const ROLE = { approver: "an Admin", admin: "a Planner", member: "a Member" } as Record<string, string>;
  const items: Omit<InboxItem, "unread">[] = [
    ...approvals.results
      // Teams can stop people approving programs they sent themselves.
      .filter((e) => e.allow_self_approval === 1 || e.sent_by_id !== user.id)
      .map((e) => ({
        key: `approve:${e.id}`,
        kind: "approve" as const,
        teamId: e.team_id,
        teamName: e.team_name,
        eventId: e.id,
        title: `${e.name} is waiting for your approval`,
        body: e.sent_by ? `Sent by ${e.sent_by}. Everyone on it is emailed once it's approved.` : "Everyone on it is emailed once it's approved.",
        at: e.sent_at ?? e.start_at,
        actions: ["approve", "open"] as InboxAction[],
        ref: {},
        until: { at: e.start_at, reason: "start" as const },
      })),
    ...joins.results.map((j) => ({
      key: `join:${j.id}`,
      kind: "join" as const,
      teamId: j.team_id,
      teamName: j.team_name,
      eventId: null,
      title: `${j.first_name} ${j.last_name} wants to join ${j.team_name}`,
      body: `${j.email} used the invite link. Check who they are before letting them in.`,
      at: j.created_at,
      actions: ["let_in", "decline_join"] as InboxAction[],
      ref: { membershipId: j.id },
      until: null,
    })),
    ...invites.results.map((i) => ({
      key: `invite:${i.id}`,
      kind: "invite" as const,
      teamId: i.team_id,
      teamName: i.team_name,
      eventId: null,
      title: `Join ${i.team_name}`,
      body: `${i.invited_by} invited you to join as ${ROLE[i.role] ?? "a Member"}.`,
      at: i.created_at,
      actions: ["join_team", "decline_invite"] as InboxAction[],
      ref: { inviteId: i.id },
      until: null,
    })),
    ...live.map((n) => ({
      key: `note:${n.id}`,
      kind: n.kind,
      teamId: n.team_id,
      teamName: n.team_name,
      eventId: n.event_id,
      title: n.title,
      body: n.body,
      at: n.created_at,
      actions: (n.event_id ? ["open", "dismiss"] : ["dismiss"]) as InboxAction[],
      ref: { noteId: n.id, taskId: n.task_id ?? undefined },
      until: (({ at, reason }) => ({ at, reason }))(noteUntil(n.kind, n, now) ?? { at: "", reason: "start" as const }),
    })).map((i) => (i.until.at ? i : { ...i, until: null })),
  ];
  const withUnread = items.map((i) => ({ ...i, unread: !seenKeys.has(i.key) })).sort((a, b) => b.at.localeCompare(a.at));
  return { items: withUnread, unread: withUnread.filter((i) => i.unread).length };
}

/** Moves notes whose moment has passed to Archived, as "expired". */
async function expireNotes(db: D1Database, userId: string, notes: { id: string; team_id: string; event_id: string | null; title: string; body: string }[], now: string) {
  await db.batch(
    notes.flatMap((n) => [
      db.prepare("UPDATE inbox_notes SET done_at = ? WHERE id = ? AND done_at IS NULL").bind(now, n.id),
      db
        .prepare(
          `INSERT INTO inbox_archive (user_id, key, team_id, event_id, outcome, title, detail, created_at) VALUES (?, ?, ?, ?, 'expired', ?, ?, ?)
           ON CONFLICT (user_id, key) DO NOTHING`,
        )
        .bind(userId, `note:${n.id}`, n.team_id, n.event_id, n.title.slice(0, 200), n.body.slice(0, 500), now),
    ]),
  );
}

/** Marks Inbox items as seen (for the unread count). They stay until handled. */
export async function markSeen(db: D1Database, userId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.batch(keys.map((k) => db.prepare("INSERT OR IGNORE INTO inbox_seen (user_id, key) VALUES (?, ?)").bind(userId, k)));
}

/**
 * Tells people something happened: a note in their Inbox, and a push to their phones.
 * `userIds` are team members; the person who did it should already be left out.
 */
export async function notifyNote(
  env: Pick<Env, "DB" | "EXPO_ACCESS_TOKEN">,
  userIds: string[],
  note: { kind: NoteKind; teamId: string; eventId?: string | null; taskId?: string | null; title: string; body: string },
): Promise<void> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  const rows = ids.map((userId) => ({ id: newId(), userId }));
  await env.DB.batch(
    rows.map((r) =>
      env.DB.prepare("INSERT INTO inbox_notes (id, user_id, team_id, event_id, task_id, kind, title, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
        r.id,
        r.userId,
        note.teamId,
        note.eventId ?? null,
        note.taskId ?? null,
        note.kind,
        note.title,
        note.body,
      ),
    ),
  );
  await Promise.all(rows.map((r) => pushInbox(env, [r.userId], { title: note.title, body: note.body, inboxKey: `note:${r.id}` })));
}

/** A push about something now waiting in people's Inbox (an approval, a join request, a part, an invite). */
export async function notifyWaiting(env: Pick<Env, "DB" | "EXPO_ACCESS_TOKEN">, userIds: string[], item: { key: string; title: string; body: string }): Promise<void> {
  await pushInbox(env, userIds, { title: item.title, body: item.body, inboxKey: item.key });
}
