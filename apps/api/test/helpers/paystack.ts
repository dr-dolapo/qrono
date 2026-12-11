import { vi } from "vitest";
import { hmacSha512Hex } from "../../src/billing/paystack";

export const PAYSTACK_SECRET = "sk_test_123";
export const PAYSTACK_WEBHOOK_SECRET = "whsec_test_abc";

/** A stand-in for Paystack's API, faked at the fetch level so the real client code runs. */
export function fakePaystack() {
  const calls: { method: string; path: string; body?: any }[] = [];
  const transactions = new Map<string, any>();
  const customers = new Map<string, number>();
  /** Card subscriptions on Paystack's side. */
  const subscriptions: { subscription_code: string; email_token: string; status: string; plan: { plan_code: string }; email: string }[] = [];
  let seq = 1000;
  const ok = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200, headers: { "Content-Type": "application/json" } });
  const notFound = () => new Response(JSON.stringify({ status: false, message: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: url.pathname + url.search, body });
      const path = url.pathname;
      if (method === "POST" && path === "/plan") return ok({ plan_code: `PLN_${++seq}`, ...body });
      if (method === "POST" && path === "/transaction/initialize") {
        // Paystack knows the transaction from now on, as abandoned until it's paid.
        transactions.set(body.reference, { id: ++seq, reference: body.reference, status: "abandoned", amount: body.amount, currency: "NGN", created_at: new Date().toISOString(), customer: { email: body.email } });
        return ok({ authorization_url: `https://checkout.paystack.test/${body.reference}`, reference: body.reference });
      }
      let m = path.match(/^\/transaction\/verify\/(.+)$/);
      if (m) {
        const ref = decodeURIComponent(m[1]!);
        return transactions.has(ref) ? ok(transactions.get(ref)) : notFound();
      }
      m = path.match(/^\/customer\/(.+)$/);
      if (m && method === "GET") {
        const id = customers.get(decodeURIComponent(m[1]!).toLowerCase());
        return id ? ok({ id }) : notFound();
      }
      if (method === "GET" && path === "/subscription") {
        const id = Number(url.searchParams.get("customer"));
        const email = [...customers.entries()].find(([, v]) => v === id)?.[0];
        return ok(subscriptions.filter((s) => s.email === email));
      }
      if (method === "POST" && path === "/subscription/disable") {
        const s = subscriptions.find((x) => x.subscription_code === body.code && x.email_token === body.token);
        if (!s) return notFound();
        s.status = "complete";
        return ok({});
      }
      return notFound();
    }),
  );

  const customer = (email: string) => {
    if (!customers.has(email.toLowerCase())) customers.set(email.toLowerCase(), ++seq);
    return customers.get(email.toLowerCase())!;
  };

  return {
    calls,
    subscriptions,
    /** The last checkout Qrono started. */
    lastCheckout: () => calls.filter((c) => c.path === "/transaction/initialize").at(-1)!.body,
    /** Records a payment on Paystack's side (amounts in naira, as people say them) and returns its reference. */
    pay(reference: string, naira: number, options: { email?: string; status?: string; currency?: string; at?: number; fee?: number } = {}): string {
      const email = options.email ?? "ada@example.com";
      customer(email);
      const at = new Date(options.at ?? Date.now()).toISOString();
      transactions.set(reference, {
        id: ++seq,
        reference,
        status: options.status ?? "success",
        amount: Math.round(naira * 100),
        currency: options.currency ?? "NGN",
        paid_at: at,
        created_at: at,
        fees: options.fee !== undefined ? Math.round(options.fee * 100) : null,
        customer: { email },
      });
      return reference;
    },
    /** A card subscription Paystack is renewing. */
    subscribe(email: string, planCode: string) {
      customer(email);
      const s = { subscription_code: `SUB_${++seq}`, email_token: `tok_${seq}`, status: "active", plan: { plan_code: planCode }, email };
      subscriptions.push(s);
      return s;
    },
  };
}

/** Signs a webhook body the way Paystack does, with the current header or the older one. */
export async function paystackHeaders(raw: string, kind: "current" | "legacy" = "current", now = Date.now()): Promise<Record<string, string>> {
  if (kind === "legacy") return { "x-paystack-signature": await hmacSha512Hex(PAYSTACK_SECRET, raw) };
  const t = Math.floor(now / 1000);
  return { "paystack-signature": `t=${t},v1=whk_test:${await hmacSha512Hex(PAYSTACK_WEBHOOK_SECRET, `${t}.${raw}`)}` };
}
