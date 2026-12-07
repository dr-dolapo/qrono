import { useCallback, useEffect, useState } from "react";
import { ApiError, api, type BillingSummary } from "./api";

/** Billing summaries per team, so the banner and the Billing page share one fetch. */
const cache = new Map<string, BillingSummary>();
const CHANGED = "qrono:billing-changed";

/** Call after paying or changing plan, so the banner and page refresh. */
export function billingChanged(teamId: string, summary?: BillingSummary) {
  if (summary) cache.set(teamId, summary);
  else cache.delete(teamId);
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: teamId }));
}

/**
 * The team's billing summary. Only Admins and Planners can see billing; for Members this
 * stays null (the API answers 403) and nothing is shown.
 */
export function useBilling(teamId: string | undefined, enabled = true) {
  const [summary, setSummary] = useState<BillingSummary | null>(() => (teamId ? (cache.get(teamId) ?? null) : null));
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!teamId || !enabled) return;
    try {
      const data = await api<BillingSummary>(`/teams/${teamId}/billing`);
      cache.set(teamId, data);
      setSummary(data);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) return;
      setError(err instanceof ApiError ? err.message : "Couldn't load billing.");
    }
  }, [teamId, enabled]);

  useEffect(() => {
    setSummary(teamId ? (cache.get(teamId) ?? null) : null);
    void load();
  }, [teamId, load]);

  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e as CustomEvent).detail !== teamId) return;
      const cached = teamId ? cache.get(teamId) : undefined;
      if (cached) setSummary(cached);
      else void load();
    };
    window.addEventListener(CHANGED, onChange);
    return () => window.removeEventListener(CHANGED, onChange);
  }, [teamId, load]);

  return { summary, error, reload: load };
}

/** Whole days left until `iso` (at least 0), rounding up so "ends tomorrow" never shows as 0. */
export function daysUntil(iso: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 86_400_000));
}

/** "14 December 2026" */
export function billingDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** Remembers which team a checkout was for, so the page Flutterwave returns to can finish it. */
const PENDING_KEY = "qrono.pendingCheckout";
export function rememberCheckout(txRef: string, teamId: string) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ txRef, teamId }));
  } catch {
    // Private browsing: the return page falls back to the current team.
  }
}
export function pendingCheckout(): { txRef: string; teamId: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export function forgetCheckout() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // ignore
  }
}
