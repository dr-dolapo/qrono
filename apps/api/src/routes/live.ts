import { Hono } from "hono";
import type { Context } from "hono";
import { currentUser, requireVerifiedUser } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { loadEvent } from "../events/access";
import { assertTeamCanPlan } from "../billing/state";
import type { CommandResult, LiveAction } from "../live/commands";

/** Send a command to the event's live room (the LiveEvent Durable Object). */
export async function liveCommand(
  c: Context<AppEnv>,
  eventId: string,
  action: LiveAction | "arm",
  by: string | null,
  extra: { broadcastId?: string } = {},
): Promise<CommandResult> {
  const room = c.env.LIVE_EVENT.get(c.env.LIVE_EVENT.idFromName(eventId));
  const res = await room.fetch("https://live/command", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Qrono-Event": eventId },
    body: JSON.stringify({ action, by, ...extra }),
  });
  return (await res.json()) as CommandResult;
}

/** Running an event live: the shared screen connection and Planner controls. */
export const live = new Hono<AppEnv>()
  .use(requireVerifiedUser)

  /**
   * WebSocket for anyone who can see the event: Admins/Planners (command
   * centre) and participants (their live view, on the web or in the app).
   * Cookie connections are checked against the app's origin so other sites
   * can't open one with the user's cookie. The mobile app signs in with a
   * bearer token instead, which other sites can't send, so it isn't checked.
   */
  .get("/:eventId/live", async (c) => {
    if (c.req.header("Upgrade") !== "websocket") return c.json({ error: "Expected a WebSocket upgrade" }, 426);
    // loadSession only accepts a bearer token when it's valid, so a signed-in user here means token auth.
    const viaToken = /^Bearer\s/.test(c.req.header("Authorization") ?? "");
    const origin = c.req.header("Origin");
    if (!viaToken && origin && origin !== c.env.APP_ORIGIN) return c.json({ error: "Cross-site request blocked." }, 403);
    const access = await loadEvent(c, c.req.param("eventId"));
    const room = c.env.LIVE_EVENT.get(c.env.LIVE_EVENT.idFromName(access.event.id));
    const headers = new Headers(c.req.raw.headers);
    headers.set("X-Qrono-Event", access.event.id);
    headers.set("X-Qrono-Viewer", access.canManage ? "manager" : "participant");
    const me = currentUser(c);
    headers.set("X-Qrono-User", me.id);
    // For "Ada is editing" markers on drafts. (Header values must be plain ASCII-safe text.)
    headers.set("X-Qrono-Name", encodeURIComponent(`${me.firstName} ${me.lastName}`));
    return room.fetch(new Request("https://live/connect", { headers }));
  })

  /** Start early, move to the next task (and undo that straight after), or end the event (QR028, QR029). Admins and Planners only. */
  .post("/:eventId/live/:action{start|next|undo|end}", async (c) => {
    const access = await loadEvent(c, c.req.param("eventId"));
    if (!access.canManage) fail(403, "Only Admins and Planners can run the event.");
    // Starting needs an active plan; an event already live can always be moved on and ended.
    if (c.req.param("action") === "start") await assertTeamCanPlan(c, access.event.team_id);
    const result = await liveCommand(c, access.event.id, c.req.param("action") as LiveAction, currentUser(c).id);
    if (!result.ok) fail(result.status as 404 | 409, result.error ?? "That didn't work.");
    return c.json(result.snapshot);
  });
