import { app } from "./app";
import { remindAboutConsoleSecurity } from "./console/security";
import type { Env } from "./env";
import { sendDueReminders } from "./reminders";
import { sendEveNotes } from "./eveNotes";
import { pruneArchive } from "./inboxArchive";
import { runBillingJobs } from "./billing/jobs";
import { runCrmJobs, runSnapshots } from "./crm/jobs";

export { LiveEvent } from "./live-event";

export default {
  fetch: app.fetch,
  /** Cron trigger (every 5 minutes): reminder emails before events, and billing notices. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendDueReminders(env).then((n) => n && console.log(`Sent ${n} reminder emails`)));
    // "Tomorrow is ready": the evening before an approved event.
    ctx.waitUntil(sendEveNotes(env).then((n) => n && console.log(`Sent ${n} evening-before notes`)).catch((err) => console.error("Evening notes failed", err)));
    // The Inbox's Archived list keeps 60 days.
    ctx.waitUntil(pruneArchive(env.DB).catch((err) => console.error("Archive cleanup failed", err)));
    // Trial reminders, renewal notices, and read-only once access ends (PRD §11).
    // Reminders to church contacts who haven't set up the team their sales agent started (PRD §12.4).
    ctx.waitUntil(runCrmJobs(env).catch((err) => console.error("CRM jobs failed", err)));
    // Once a day: pipeline figures for the CRM's reports (PRD §12.7).
    ctx.waitUntil(runSnapshots(env).catch((err) => console.error("CRM snapshots failed", err)));
    // Reminds the product owner to turn the Console's extra sign-in protection back on (PRD §13.3).
    ctx.waitUntil(remindAboutConsoleSecurity(env).catch((err) => console.error("Console reminder failed", err)));
    ctx.waitUntil(runBillingJobs(env).then((n) => n && console.log(`Sent ${n} billing emails`)).catch((err) => console.error("Billing jobs failed", err)));
  },
} satisfies ExportedHandler<Env>;
