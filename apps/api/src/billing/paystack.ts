import type { Env } from "../env";

/**
 * A small client for Paystack's API (https://paystack.com/docs/api). Paystack works in kobo,
 * like Qrono, so amounts pass straight through.
 */
const DEFAULT_BASE = "https://api.paystack.co";

export class PaymentProviderError extends Error {}

/** Payments are on once the secret key is set. (The webhook signing secret is checked when present.) */
export function paymentsConfigured(env: Env): boolean {
  return Boolean(env.PAYSTACK_SECRET_KEY);
}

async function call<T>(env: Env, method: string, path: string, body?: unknown): Promise<T> {
  if (!env.PAYSTACK_SECRET_KEY) throw new PaymentProviderError("Paystack isn't set up (PAYSTACK_SECRET_KEY is missing).");
  const res = await fetch(`${env.PAYSTACK_BASE_URL ?? DEFAULT_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: unknown } | null;
  if (!res.ok || data?.status !== true) {
    throw new PaymentProviderError(`Paystack ${method} ${path} failed (${res.status}): ${data?.message ?? "no message"}`);
  }
  return data.data as T;
}

/** Creates a plan (what card subscriptions renew against). Returns its plan code (PLN_…). */
export async function createPlan(env: Env, input: { name: string; amountKobo: number; interval: "monthly" | "annually" }): Promise<string> {
  const plan = await call<{ plan_code: string }>(env, "POST", "/plan", {
    name: input.name,
    amount: input.amountKobo,
    interval: input.interval,
    currency: "NGN",
  });
  return plan.plan_code;
}

export interface CheckoutInput {
  reference: string;
  amountKobo: number;
  callbackUrl: string;
  /** Where Paystack sends people who close the checkout without paying. */
  cancelUrl: string;
  email: string;
  description: string;
  /** Card subscriptions renew automatically against this plan. */
  planCode?: string;
  channels: string[];
  metadata: Record<string, string>;
}

/** Starts a hosted checkout and returns the link to send the payer to. */
export async function createCheckout(env: Env, input: CheckoutInput): Promise<string> {
  const data = await call<{ authorization_url: string }>(env, "POST", "/transaction/initialize", {
    reference: input.reference,
    amount: input.amountKobo,
    currency: "NGN",
    email: input.email,
    callback_url: input.callbackUrl,
    channels: input.channels,
    ...(input.planCode ? { plan: input.planCode } : {}),
    metadata: {
      ...input.metadata,
      cancel_action: input.cancelUrl,
      custom_fields: [{ display_name: "For", variable_name: "description", value: input.description }],
    },
  });
  return data.authorization_url;
}

/** A payment as Qrono uses it, whichever way it arrived. */
export interface PaymentTx {
  /** Unique across providers: "paystack:<id>". */
  id: string;
  reference: string;
  /** "successful", "failed" (failed or reversed), or "pending" (not finished yet: abandoned, ongoing, processing…). */
  status: "successful" | "failed" | "pending";
  amountKobo: number;
  currency: string;
  paidAt: string;
  email: string;
  /** Paystack's fee on the payment. Commission is worked out after it (PRD §12.3). */
  feeKobo: number;
}

interface PaystackTransaction {
  id: number;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  paid_at?: string | null;
  created_at?: string;
  createdAt?: string;
  fees?: number | null;
  customer?: { email?: string };
}

/** Always ask Paystack directly before acting on a payment: never trust a redirect or a webhook body alone. */
export async function verifyByReference(env: Env, reference: string): Promise<PaymentTx> {
  const tx = await call<PaystackTransaction>(env, "GET", `/transaction/verify/${encodeURIComponent(reference)}`);
  return {
    id: `paystack:${tx.id}`,
    reference: tx.reference,
    status: tx.status === "success" ? "successful" : tx.status === "failed" || tx.status === "reversed" ? "failed" : "pending",
    amountKobo: tx.amount,
    currency: tx.currency,
    paidAt: tx.paid_at ?? tx.created_at ?? tx.createdAt ?? new Date().toISOString(),
    email: tx.customer?.email ?? "",
    feeKobo: typeof tx.fees === "number" && tx.fees > 0 ? tx.fees : 0,
  };
}

interface PaystackSubscription {
  subscription_code: string;
  email_token: string;
  status: string;
  plan?: { plan_code?: string } | number;
}

/**
 * Stops a card renewing: disables the payer's active Paystack subscriptions on that plan.
 * Best effort; returns how many were stopped.
 */
export async function cancelCardRenewals(env: Env, email: string, planCode: string): Promise<number> {
  const customer = await call<{ id: number }>(env, "GET", `/customer/${encodeURIComponent(email)}`).catch((err) => {
    if (err instanceof PaymentProviderError && / \(404\)/.test(err.message)) return null;
    throw err;
  });
  if (!customer) return 0;
  const subs = await call<PaystackSubscription[]>(env, "GET", `/subscription?customer=${customer.id}&perPage=100`);
  let stopped = 0;
  for (const s of subs ?? []) {
    const code = typeof s.plan === "object" ? s.plan?.plan_code : undefined;
    if (code !== planCode || (s.status !== "active" && s.status !== "attention")) continue;
    await call(env, "POST", "/subscription/disable", { code: s.subscription_code, token: s.email_token });
    stopped += 1;
  }
  return stopped;
}

/**
 * Is this webhook really from Paystack? Accepts the current `Paystack-Signature` (signed with the
 * whsec_ webhook signing secret, with a timestamp) and the older `X-Paystack-Signature` (signed
 * with the secret key), which Paystack still sends while accounts move over.
 */
export async function validWebhookSignature(env: Env, raw: string, headers: { current?: string; legacy?: string }, now = Date.now()): Promise<boolean> {
  if (env.PAYSTACK_WEBHOOK_SECRET && headers.current) {
    const parts = headers.current.split(",").map((p) => p.trim());
    const t = parts.find((p) => p.startsWith("t="))?.slice(2);
    const sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3).split(":").pop()!.toLowerCase());
    if (t && /^\d+$/.test(t) && Math.abs(now / 1000 - Number(t)) <= 300) {
      const expected = await hmacSha512Hex(env.PAYSTACK_WEBHOOK_SECRET, `${t}.${raw}`);
      if (sigs.some((s) => sameText(s, expected))) return true;
    }
  }
  if (env.PAYSTACK_SECRET_KEY && headers.legacy) {
    const expected = await hmacSha512Hex(env.PAYSTACK_SECRET_KEY, raw);
    if (sameText(headers.legacy.toLowerCase(), expected)) return true;
  }
  return false;
}

export async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
