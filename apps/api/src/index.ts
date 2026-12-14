import { app } from "./app";
import { remindAboutConsoleSecurity } from "./console/security";
import type { Env } from "./env";
import { tracked } from "./jobRuns";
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
    // Each job records when it ran and how it went, for the Console's Operations page.
    const run = (name: string, work: () => Promise<unknown>) => ctx.waitUntil(tracked(env, name, work));
    run("Event reminder emails", () => sendDueReminders(env));
    // "Tomorrow is ready": the evening before an approved event.
    run("Evening-before notes", () => sendEveNotes(env));
    // The Inbox's Archived list keeps 60 days.
    run("Inbox archive cleanup", () => pruneArchive(env.DB));
    // Reminders to church contacts who haven't set up the team their sales agent started (PRD §12.4).
    run("CRM reminders", () => runCrmJobs(env));
    // Once a day: pipeline figures for the CRM's reports (PRD §12.7).
    run("CRM snapshots", () => runSnapshots(env));
    // Reminds the product owner to turn the Console's extra sign-in protection back on (PRD §13.3).
    run("Console protection reminder", () => remindAboutConsoleSecurity(env));
    // Trial reminders, renewal notices, and read-only once access ends (PRD §11).
    run("Billing emails", () => runBillingJobs(env));
  },
} satisfies ExportedHandler<Env>;
