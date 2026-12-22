import type { Env } from "./env";

/** Runs a background job and records when it ran and how it went (shown in the Console). */
export async function tracked<T>(env: Pick<Env, "DB">, name: string, work: () => Promise<T>): Promise<T | undefined> {
  const started = new Date().toISOString();
  await env.DB.prepare("INSERT INTO job_runs (name, last_started_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET last_started_at = excluded.last_started_at")
    .bind(name, started)
    .run()
    .catch(() => undefined);
  try {
    const result = await work();
    await env.DB.prepare("UPDATE job_runs SET last_finished_at = ?, last_ok = 1, last_error = NULL, last_result = ? WHERE name = ?")
      .bind(new Date().toISOString(), result === undefined ? null : JSON.stringify(result), name)
      .run()
      .catch(() => undefined);
    return result;
  } catch (err) {
    console.error(`Job ${name} failed`, err);
    await env.DB.prepare("UPDATE job_runs SET last_finished_at = ?, last_ok = 0, last_error = ? WHERE name = ?")
      .bind(new Date().toISOString(), String(err instanceof Error ? err.message : err).slice(0, 500), name)
      .run()
      .catch(() => undefined);
    return undefined;
  }
}
