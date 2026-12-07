import { app } from "./app";
import type { Env } from "./env";
import { sendDueReminders } from "./reminders";
import { pruneArchive } from "./inboxArchive";
import { runBillingJobs } from "./billing/jobs";

export { LiveEvent } from "./live-event";

export default {
  fetch: app.fetch,
  /** Cron trigger (every 5 minutes): reminder emails before events, and billing notices. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendDueReminders(env).then((n) => n && console.log(`Sent ${n} reminder emails`)));
    // The Inbox's Archived list keeps 60 days.
    ctx.waitUntil(pruneArchive(env.DB).catch((err) => console.error("Archive cleanup failed", err)));
    // Trial reminders, renewal notices, and read-only once access ends (PRD §11).
    ctx.waitUntil(runBillingJobs(env).then((n) => n && console.log(`Sent ${n} billing emails`)).catch((err) => console.error("Billing jobs failed", err)));
  },
} satisfies ExportedHandler<Env>;
