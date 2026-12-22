import { useCallback, useEffect, useState } from "react";
import { ACTION_LABEL, ApiError, api, when, type AuditEntry } from "../api";
import { Alert, Shell } from "../components";

function details(e: AuditEntry): string {
  const after = e.after as Record<string, unknown> | null;
  if (e.action === "auth.signed_in" && after) {
    if (after.with === "recovery_code") return `With a recovery code (${after.recoveryCodesLeft} left)`;
    return after.with === "password" ? "With a password" : "With the authenticator app";
  }
  if (e.action === "search" && after) return `“${after.q}”`;
  if (e.action === "staff.added" && after) return String(after.email);
  if (e.action === "event.ended" && after) return `${after.event}${e.reason ? ` · ${e.reason}` : ""}`;
  return e.reason ?? "";
}

export function Audit() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (before?: string) => {
    try {
      const res = await api<{ entries: AuditEntry[]; next: string | null }>(`/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`);
      setEntries((old) => (before ? [...old, ...res.entries] : res.entries));
      setNext(res.next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load the audit log.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Shell crumbs="Audit log">
      <h1>Audit log</h1>
      <p className="muted lede">Everything staff do in the Console, newest first. Entries can't be changed or deleted.</p>
      <Alert>{error}</Alert>
      <div className="card table-card">
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What</th>
              <th>Details</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td className="nowrap">{when(e.at)}</td>
                <td>{e.staff ?? "—"}</td>
                <td>
                  <b>{ACTION_LABEL[e.action] ?? e.action}</b>
                </td>
                <td className="muted">{details(e)}</td>
                <td className="muted mono">{e.ip ?? ""}</td>
              </tr>
            ))}
            {next !== undefined && entries.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Nothing yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {next && (
        <button type="button" className="button" onClick={() => void load(next)}>
          Show older
        </button>
      )}
    </Shell>
  );
}
