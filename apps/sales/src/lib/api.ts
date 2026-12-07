import { CRM_URL } from "../config";
import { reportOnline } from "./connectivity";

/** An error from the CRM API, with a message that's safe to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly fields: Record<string, string> = {},
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

/** Calls the CRM API (/api/crm). Throws ApiError; code "network" when the server can't be reached. */
export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    // Tells the API to hand back a session token instead of a browser cookie.
    "X-Qrono-Client": "mobile",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const sent = authToken;
  if (sent) headers.Authorization = `Bearer ${sent}`;

  let res: Response;
  try {
    res = await fetch(`${CRM_URL}/api/crm${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    reportOnline(false);
    throw new ApiError(0, "No connection. Your changes are saved on this phone and will be sent when you're back online.", "network");
  }
  reportOnline(true);
  const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string; fields?: Record<string, string> }) | null;
  if (!res.ok) {
    if (res.status === 401 && sent && sent === authToken) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? "Something went wrong. Please try again.", data?.code, data?.fields ?? {}, (data ?? {}) as Record<string, unknown>);
  }
  return data as T;
}
