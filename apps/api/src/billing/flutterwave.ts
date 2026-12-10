import type { Env } from "../env";

/**
 * A small client for Flutterwave's v3 API (https://developer.flutterwave.com/docs).
 * Amounts sent to and received from Flutterwave are in naira; Qrono stores kobo.
 */
const DEFAULT_BASE = "https://api.flutterwave.com/v3";

export class FlutterwaveError extends Error {}

export function paymentsConfigured(env: Env): boolean {
  return Boolean(env.FLW_SECRET_KEY && env.FLW_WEBHOOK_HASH);
}

async function call<T>(env: Env, method: string, path: string, body?: unknown): Promise<T> {
  if (!env.FLW_SECRET_KEY) throw new FlutterwaveError("Flutterwave isn't set up (FLW_SECRET_KEY is missing).");
  const res = await fetch(`${env.FLW_BASE_URL ?? DEFAULT_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.FLW_SECRET_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { status?: string; message?: string; data?: unknown } | null;
  if (!res.ok || data?.status !== "success") {
    throw new FlutterwaveError(`Flutterwave ${method} ${path} failed (${res.status}): ${data?.message ?? "no message"}`);
  }
  return data.data as T;
}

export const toNaira = (kobo: number) => kobo / 100;
export const toKobo = (naira: number) => Math.round(naira * 100);

/** Creates a payment plan (what card subscriptions renew against). Returns its ID. */
export async function createPaymentPlan(env: Env, input: { name: string; amountKobo: number; interval: "monthly" | "yearly" }): Promise<string> {
  const plan = await call<{ id: number }>(env, "POST", "/payment-plans", {
    name: input.name,
    amount: toNaira(input.amountKobo),
    interval: input.interval,
    currency: "NGN",
  });
  return String(plan.id);
}

export interface CheckoutInput {
  txRef: string;
  amountKobo: number;
  redirectUrl: string;
  customer: { email: string; name: string };
  description: string;
  /** Card subscriptions renew automatically against this payment plan. */
  paymentPlanId?: string;
  paymentOptions: string;
  meta: Record<string, string>;
}

/** Starts a hosted checkout and returns the link to send the payer to. */
export async function createCheckout(env: Env, input: CheckoutInput): Promise<string> {
  const data = await call<{ link: string }>(env, "POST", "/payments", {
    tx_ref: input.txRef,
    amount: toNaira(input.amountKobo),
    currency: "NGN",
    redirect_url: input.redirectUrl,
    payment_options: input.paymentOptions,
    ...(input.paymentPlanId ? { payment_plan: input.paymentPlanId } : {}),
    customer: input.customer,
    customizations: { title: "Qrono", description: input.description },
    meta: input.meta,
  });
  return data.link;
}

/** A transaction as Flutterwave reports it from its verify endpoints. */
export interface FlwTransaction {
  id: number;
  tx_ref: string;
  status: string;
  amount: number;
  currency: string;
  created_at: string;
  customer: { email: string; name?: string };
  payment_type?: string;
  /** Flutterwave's fee on the payment, in naira. Commission is worked out after it (PRD §12.3). */
  app_fee?: number;
}

/** Always ask Flutterwave directly before acting on a payment: never trust a redirect or a webhook body alone. */
export async function verifyTransaction(env: Env, transactionId: string | number): Promise<FlwTransaction> {
  return call<FlwTransaction>(env, "GET", `/transactions/${encodeURIComponent(String(transactionId))}/verify`);
}

export async function verifyByReference(env: Env, txRef: string): Promise<FlwTransaction> {
  return call<FlwTransaction>(env, "GET", `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`);
}

interface FlwSubscription {
  id: number;
  status: string;
  plan: number;
  customer: { customer_email: string };
}

/**
 * Stops a card renewing: cancels the payer's active Flutterwave subscriptions on that payment plan.
 * Best effort; returns how many were cancelled.
 */
export async function cancelCardRenewals(env: Env, email: string, paymentPlanId: string): Promise<number> {
  const subs = await call<FlwSubscription[]>(
    env,
    "GET",
    `/subscriptions?status=active&email=${encodeURIComponent(email)}&plan=${encodeURIComponent(paymentPlanId)}`,
  );
  let cancelled = 0;
  for (const s of subs ?? []) {
    if (s.status !== "active") continue;
    await call(env, "PUT", `/subscriptions/${s.id}/cancel`);
    cancelled += 1;
  }
  return cancelled;
}

/** Webhooks carry the secret hash set in the Flutterwave dashboard in the `verif-hash` header. */
export function validWebhookHash(env: Env, header: string | undefined): boolean {
  const expected = env.FLW_WEBHOOK_HASH;
  if (!expected || !header || header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}
