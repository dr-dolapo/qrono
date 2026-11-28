import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { currentUser, inBackground, requireVerifiedUser } from "../auth/session";
import { notifyNote } from "../inbox";
import { sendEmail } from "../mail";
import { loadTeam } from "../teams/settings";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { loadEvent } from "../events/access";
import { newId, nowIso } from "../ids";
import { SNOOZE_MS } from "../live/broadcasts";
import { json } from "../validation";
import { liveCommand } from "./live";

interface ReceiptRow {
  broadcast_id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  response: "none" | "acknowledged" | "snoozed" | "done";
  responded_at: string | null;
  snooze_until: string | null;
  snooze_count: number;
}

/**
 * Broadcasts during a live event (PRD §9.6). Admins and Planners send;
 * registered participants receive and reply. Guests don't get broadcasts.
 */
/**
 * Posts a message to everyone on the program with an account (pushed to their phones), from
 * `senderId`. Used for notices like a delayed start.
 */
export async function postNotice(c: Context<AppEnv>, eventId: string, senderId: string, body: string): Promise<void> {
  const { results } = await c.env.DB.prepare("SELECT DISTINCT user_id FROM event_participants WHERE event_id = ? AND user_id IS NOT NULL")
    .bind(eventId)
    .all<{ user_id: string }>();
  const recipients = results.map((r) => r.user_id).filter((id) => id !== senderId);
  const id = newId();
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO broadcasts (id, event_id, sent_by, body, audience, sent_at) VALUES (?, ?, ?, ?, 'everyone', ?)").bind(id, eventId, senderId, body, now),
    ...recipients.map((userId) => c.env.DB.prepare("INSERT INTO broadcast_receipts (broadcast_id, user_id, delivered_at) VALUES (?, ?, ?)").bind(id, userId, now)),
  ]);
  await liveCommand(c, eventId, "broadcast", senderId, { broadcastId: id });
}

/** Where reports of messages go, besides the team's Admins. */
export const SUPPORT_EMAIL = "support@qrono.co.uk";

const ROLE_LABEL: Record<string, string> = { approver: "Admin", admin: "Planner" };

const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export const broadcasts = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  /**
   * The event's group chat, oldest first, for anyone on the team who can open the event. Messages
   * from people I've blocked are left out; removed ones show as removed.
   */
  .get("/:eventId/broadcasts", async (c) => {
    const access = await loadEvent(c, c.req.param("eventId"));
    const me = currentUser(c);
    const { results } = await c.env.DB.prepare(
      `SELECT b.id, b.body, b.sent_at, b.sent_by, b.deleted_at, u.first_name || ' ' || u.last_name AS name, m.role
         FROM broadcasts b
         JOIN users u ON u.id = b.sent_by
         LEFT JOIN team_memberships m ON m.team_id = ? AND m.user_id = b.sent_by
        WHERE b.event_id = ?
          AND b.sent_by NOT IN (SELECT blocked_user_id FROM user_blocks WHERE user_id = ?)
        ORDER BY b.sent_at, b.rowid`,
    )
      .bind(access.event.team_id, access.event.id, me.id)
      .all<{ id: string; body: string; sent_at: string; sent_by: string; deleted_at: string | null; name: string; role: string | null }>();
    const messages = results.map((m) => ({
      id: m.id,
      body: m.deleted_at ? null : m.body,
      removed: !!m.deleted_at,
      sentAt: m.sent_at,
      sender: { userId: m.sent_by, name: m.name, role: ROLE_LABEL[m.role ?? ""] ?? null },
      mine: m.sent_by === me.id,
    }));
    return c.json({
      canSend: access.event.status !== "past",
      // Team Admins can remove anyone's message (after a report, say).
      canModerate: access.role === "approver",
      messages,
      // Older app versions read this list, newest first.
      broadcasts: messages
        .filter((m) => !m.removed)
        .reverse()
        .map((m) => ({ id: m.id, body: m.body, sentBy: m.sender.name, sentAt: m.sentAt, response: "acknowledged" })),
    });
  })

  /**
   * Post to the event chat: anyone on the team who can open the event, until it's over.
   * Messages from Admins and Planners are pushed to everyone on the program and the team's
   * Admins and Planners; Members' messages just appear in the chat.
   */
  .post("/:eventId/broadcasts", json(z.object({ body: z.string().trim().min(1, "Write a message.").max(1000, "Keep it under 1,000 characters.") })), async (c) => {
    const access = await loadEvent(c, c.req.param("eventId"));
    const { event } = access;
    if (event.status === "past") fail(409, "This event is over, so its chat is closed.", { code: "event_past" });
    const me = currentUser(c);
    const { body } = c.req.valid("json");

    let recipients: string[] = [];
    if (access.canManage) {
      const { results } = await c.env.DB.prepare(
        `SELECT DISTINCT id FROM (
           SELECT p.user_id AS id FROM event_participants p WHERE p.event_id = ? AND p.user_id IS NOT NULL
           UNION
           SELECT m.user_id AS id FROM team_memberships m WHERE m.team_id = ? AND m.status = 'active' AND m.role IN ('approver', 'admin')
         )
         WHERE id <> ? AND id NOT IN (SELECT user_id FROM user_blocks WHERE blocked_user_id = ?)`,
      )
        .bind(event.id, event.team_id, me.id, me.id)
        .all<{ id: string }>();
      recipients = results.map((r) => r.id);
    }

    const id = newId();
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO broadcasts (id, event_id, sent_by, body, audience, sent_at) VALUES (?, ?, ?, ?, 'everyone', ?)").bind(id, event.id, me.id, body, now),
      ...recipients.map((userId) => c.env.DB.prepare("INSERT INTO broadcast_receipts (broadcast_id, user_id, delivered_at) VALUES (?, ?, ?)").bind(id, userId, now)),
    ]);
    // Refreshes everyone's open chat; pushes to the recipients.
    await liveCommand(c, event.id, "broadcast", me.id, { broadcastId: id });
    return c.json({ broadcast: { id, recipients: recipients.length } }, 201);
  })

  /** Remove a message: its sender, or a team Admin. It shows as "Message removed". */
  .delete("/:eventId/broadcasts/:broadcastId", async (c) => {
    const access = await loadEvent(c, c.req.param("eventId"));
    const me = currentUser(c);
    const msg = await c.env.DB.prepare("SELECT sent_by FROM broadcasts WHERE id = ? AND event_id = ? AND deleted_at IS NULL")
      .bind(c.req.param("broadcastId"), access.event.id)
      .first<{ sent_by: string }>();
    if (!msg) fail(404, "Message not found.");
    if (msg.sent_by !== me.id && access.role !== "approver") fail(403, "Only the sender or a team Admin can remove this message.");
    await c.env.DB.prepare("UPDATE broadcasts SET body = '', deleted_at = ?, deleted_by = ? WHERE id = ?").bind(nowIso(), me.id, c.req.param("broadcastId")).run();
    await liveCommand(c, access.event.id, "replied", me.id);
    return c.json({ removed: true });
  })

  /** Report a message: the team's Admins get an Inbox note (and a push), and Qrono gets an email. */
  .post(
    "/:eventId/broadcasts/:broadcastId/report",
    json(z.object({ reason: z.string().trim().max(500).optional() })),
    async (c) => {
      const access = await loadEvent(c, c.req.param("eventId"));
      const { event } = access;
      const me = currentUser(c);
      const msg = await c.env.DB.prepare(
        `SELECT b.id, b.body, b.sent_by, b.sent_at, u.first_name || ' ' || u.last_name AS name, u.email
           FROM broadcasts b JOIN users u ON u.id = b.sent_by WHERE b.id = ? AND b.event_id = ? AND b.deleted_at IS NULL`,
      )
        .bind(c.req.param("broadcastId"), event.id)
        .first<{ id: string; body: string; sent_by: string; sent_at: string; name: string; email: string }>();
      if (!msg) fail(404, "Message not found.");
      if (msg.sent_by === me.id) fail(400, "You can't report your own message. You can remove it instead.");
      const { reason } = c.req.valid("json");
      await c.env.DB.prepare("INSERT INTO message_reports (id, broadcast_id, reported_by, reason) VALUES (?, ?, ?, ?)").bind(newId(), msg.id, me.id, reason ?? null).run();

      const team = (await loadTeam(c.env.DB, event.team_id))!;
      const reporter = `${me.firstName} ${me.lastName}`;
      const snippet = msg.body.length > 120 ? `${msg.body.slice(0, 117)}…` : msg.body;
      const { results: admins } = await c.env.DB.prepare("SELECT user_id FROM team_memberships WHERE team_id = ? AND status = 'active' AND role = 'approver'")
        .bind(event.team_id)
        .all<{ user_id: string }>();
      inBackground(
        c,
        notifyNote(c.env, admins.map((a) => a.user_id).filter((id) => id !== me.id), {
          kind: "message_reported",
          teamId: event.team_id,
          eventId: event.id,
          title: `A message was reported in ${event.name}`,
          body: `${reporter} reported ${msg.name}'s message: “${snippet}”. Open the chat and hold the message to remove it.`,
        }),
      );
      const text = [
        `${reporter} (${me.email}) reported a message in Qrono.`,
        ``,
        `Team: ${team.name} (${event.team_id})`,
        `Event: ${event.name} (${event.id})`,
        `From: ${msg.name} (${msg.email}), ${msg.sent_at}`,
        `Message ${msg.id}:`,
        msg.body,
        ``,
        `Reason: ${reason || "(none given)"}`,
      ].join("\n");
      inBackground(c, sendEmail(c.env, { to: SUPPORT_EMAIL, subject: `Reported message: ${team.name} / ${event.name}`, text, html: `<pre>${escapeHtml(text)}</pre>` }));
      return c.json({ reported: true }, 201);
    },
  )

  /** QR041: reply to a broadcast. Snooze brings it back after 3 minutes. */
  .post(
    "/:eventId/broadcasts/:broadcastId/respond",
    json(z.object({ response: z.enum(["acknowledged", "snoozed", "done"], { error: "Choose a reply." }) })),
    async (c) => {
      const { event } = await loadEvent(c, c.req.param("eventId"));
      if (event.status !== "live") fail(409, "This event isn't live any more.");
      const me = currentUser(c);
      const { response } = c.req.valid("json");
      const now = Date.now();
      const snoozeUntil = response === "snoozed" ? new Date(now + SNOOZE_MS).toISOString() : null;

      const res = await c.env.DB.prepare(
        `UPDATE broadcast_receipts
            SET response = ?, responded_at = ?, snooze_until = ?, snooze_count = snooze_count + ?
          WHERE broadcast_id = ? AND user_id = ?
            AND broadcast_id IN (SELECT id FROM broadcasts WHERE event_id = ?)`,
      )
        .bind(response, new Date(now).toISOString(), snoozeUntil, response === "snoozed" ? 1 : 0, c.req.param("broadcastId"), me.id, event.id)
        .run();
      if (!res.meta.changes) fail(404, "Broadcast not found.");

      // Re-plan the room's alarm (for the snooze) and refresh Planners' reply views.
      await liveCommand(c, event.id, "replied", me.id);
      return c.json({ response, snoozeUntil });
    },
  );
