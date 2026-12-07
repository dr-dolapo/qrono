import { randomUUID } from "expo-crypto";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ApiError, api } from "./api";
import { readCache, removeCache, writeCache } from "./cache";
import { onConnectivityChange } from "./connectivity";
import type { Activity, Prospect, ProspectDetail } from "./types";

/**
 * Working with no signal (PRD §12.8). New leads and visits, calls, notes and follow-ups are saved
 * on the phone first and sent in order when the CRM can be reached. Each carries an ID made on
 * the phone (clientId), so the server never adds the same one twice, even if a send is retried.
 * Starting a trial and claiming need a connection, because the server must check the church isn't taken.
 */

export interface NewLead {
  name: string;
  denomination?: string;
  address?: string;
  cityId?: string | null;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  consent?: boolean;
  visited?: boolean;
  note?: string;
}

export interface NewActivity {
  type: "visit" | "call" | "note" | "follow_up";
  body?: string;
  dueAt?: string;
  occurredAt?: string;
}

type Pending =
  | { id: string; kind: "lead"; clientId: string; body: NewLead; createdAt: string }
  | { id: string; kind: "activity"; clientId: string; prospectId: string; body: NewActivity; createdAt: string };

const OUTBOX = "outbox";
const IDS = "ids";
let items: Pending[] = readCache<Pending[]>(OUTBOX)?.value ?? [];
/** Offline leads' server IDs, once sent: local:<clientId> → server ID. */
let ids: Record<string, string> = readCache<Record<string, string>>(IDS)?.value ?? {};
let version = 0;
const listeners = new Set<() => void>();

function changed() {
  version += 1;
  for (const l of listeners) l();
}
function save(next: Pending[]) {
  items = next;
  writeCache(OUTBOX, items);
  changed();
}

export const isLocalId = (id: string) => id.startsWith("local:");
/** The server's ID for a lead made offline, once it has been sent. */
export const resolveId = (id: string) => (isLocalId(id) ? (ids[id] ?? id) : id);

/** Leads still waiting to be sent, shaped like the server's prospects so lists can show them. */
export function pendingLeads(): Prospect[] {
  return items
    .filter((p): p is Extract<Pending, { kind: "lead" }> => p.kind === "lead")
    .map((p) => ({
      id: `local:${p.clientId}`,
      name: p.body.name,
      denomination: p.body.denomination ?? null,
      address: p.body.address ?? null,
      city: null,
      contact: { name: p.body.contactName ?? null, email: p.body.contactEmail ?? null, phone: p.body.contactPhone ?? null },
      owner: null,
      stage: "lead",
      lostReason: null,
      source: "fsa",
      team: null,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
    }));
}

/** Visits, calls, notes and follow-ups for a prospect that are still waiting to be sent. */
export function pendingActivities(prospectId: string): Activity[] {
  return items
    .filter((p): p is Extract<Pending, { kind: "activity" }> => p.kind === "activity" && (p.prospectId === prospectId || resolveId(p.prospectId) === prospectId))
    .map((p) => ({
      id: `local:${p.clientId}`,
      type: p.body.type,
      body: p.body.body ?? null,
      occurredAt: p.body.occurredAt ?? p.createdAt,
      dueAt: p.body.dueAt ?? null,
      completedAt: null,
      author: null,
    }));
}

/**
 * Logs a lead. Online: sent straight away (a possible duplicate comes back as an error to show).
 * Offline: saved on the phone and sent later. Returns the prospect's ID (local:… until sent).
 */
export async function addLead(body: NewLead, confirmDuplicate = false): Promise<string> {
  const clientId = randomUUID();
  try {
    const res = await api<ProspectDetail>("/prospects", { body: { ...body, clientId, confirmDuplicate } });
    changed();
    return res.prospect.id;
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "network") throw err;
    save([...items, { id: clientId, kind: "lead", clientId, body, createdAt: new Date().toISOString() }]);
    return `local:${clientId}`;
  }
}

/** Adds a visit, call, note or follow-up. Saved on the phone first if offline (or if its lead hasn't been sent yet). */
export async function addActivity(prospectId: string, body: NewActivity): Promise<ProspectDetail | null> {
  const clientId = randomUUID();
  const target = resolveId(prospectId);
  if (!isLocalId(target)) {
    try {
      const res = await api<ProspectDetail>(`/prospects/${target}/activities`, { body: { ...body, clientId } });
      changed();
      return res;
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "network") throw err;
    }
  }
  // When it happened is kept, so it's recorded at the right time even if sent hours later.
  save([...items, { id: clientId, kind: "activity", clientId, prospectId, body: { ...body, occurredAt: body.occurredAt ?? new Date().toISOString() }, createdAt: new Date().toISOString() }]);
  return null;
}

let flushing = false;
let lastError: string | null = null;

/** Sends what's waiting, oldest first. Stops when the connection drops. */
export async function flush(): Promise<void> {
  if (flushing || items.length === 0) return;
  flushing = true;
  try {
    for (const next of [...items]) {
      try {
        if (next.kind === "lead") {
          // The agent couldn't see a duplicate warning offline: send it anyway and let the City Lead sort it out.
          const res = await api<ProspectDetail>("/prospects", { body: { ...next.body, clientId: next.clientId, confirmDuplicate: true } });
          ids = { ...ids, [`local:${next.clientId}`]: res.prospect.id };
          writeCache(IDS, ids);
        } else {
          const target = resolveId(next.prospectId);
          if (isLocalId(target)) continue; // Its lead hasn't gone yet.
          await api(`/prospects/${target}/activities`, { body: { ...next.body, clientId: next.clientId } });
        }
        lastError = null;
      } catch (err) {
        if (err instanceof ApiError && err.code === "network") return;
        if (err instanceof ApiError && err.status === 401) return;
        // The server said no (e.g. the lead was removed): keep going, but say so.
        lastError = err instanceof ApiError ? `${err.message} (${next.kind === "lead" ? next.body.name : "an activity"})` : "One change couldn't be sent.";
      }
      save(items.filter((p) => p.id !== next.id));
    }
  } finally {
    flushing = false;
    changed();
  }
}

export function useSync() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version,
    () => version,
  );
}

export const pendingCount = () => items.length;
export const syncError = () => lastError;

export function clearSync() {
  items = [];
  ids = {};
  removeCache(OUTBOX);
  removeCache(IDS);
  changed();
}

// Send when the connection comes back, when the app comes to the front, and every 30 seconds.
onConnectivityChange((online) => {
  if (online) void flush();
});
AppState.addEventListener("change", (s) => {
  if (s === "active") void flush();
});
setInterval(() => {
  if (items.length > 0) void flush();
}, 30_000);
