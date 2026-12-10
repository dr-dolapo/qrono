import { vi } from "vitest";

/** A stand-in for Flutterwave's v3 API. */
export function fakeFlutterwave() {
  const calls: { method: string; path: string; body?: any }[] = [];
  const transactions = new Map<string, any>();
  const subscriptions: { id: number; status: string; plan: number; customer: { customer_email: string } }[] = [];
  let seq = 1000;
  const ok = (data: unknown) => new Response(JSON.stringify({ status: "success", message: "ok", data }), { status: 200, headers: { "Content-Type": "application/json" } });
  const notFound = () => new Response(JSON.stringify({ status: "error", message: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: url.pathname + url.search, body });
      const path = url.pathname.replace(/^\/v3/, "");
      if (method === "POST" && path === "/payment-plans") return ok({ id: ++seq, ...body });
      if (method === "POST" && path === "/payments") return ok({ link: `https://checkout.flutterwave.test/${body.tx_ref}` });
      let m = path.match(/^\/transactions\/(\d+)\/verify$/);
      if (m) return transactions.has(m[1]!) ? ok(transactions.get(m[1]!)) : notFound();
      if (path === "/transactions/verify_by_reference") {
        const tx = [...transactions.values()].find((x) => x.tx_ref === url.searchParams.get("tx_ref"));
        return tx ? ok(tx) : notFound();
      }
      if (method === "GET" && path === "/subscriptions") {
        return ok(subscriptions.filter((s) => s.customer.customer_email === url.searchParams.get("email") && String(s.plan) === url.searchParams.get("plan") && s.status === "active"));
      }
      m = path.match(/^\/subscriptions\/(\d+)\/cancel$/);
      if (m && method === "PUT") {
        const s = subscriptions.find((x) => x.id === Number(m![1]));
        if (s) s.status = "cancelled";
        return ok({});
      }
      return notFound();
    }),
  );

  return {
    calls,
    subscriptions,
    /** Records a payment on Flutterwave's side and returns its transaction ID. */
    pay(txRef: string, naira: number, options: { email?: string; status?: string; currency?: string; at?: number; fee?: number } = {}): string {
      const id = String(++seq);
      transactions.set(id, {
        id: Number(id),
        tx_ref: txRef,
        status: options.status ?? "successful",
        amount: naira,
        currency: options.currency ?? "NGN",
        created_at: new Date(options.at ?? Date.now()).toISOString(),
        customer: { email: options.email ?? "ada@example.com", name: "Ada Okafor" },
        ...(options.fee !== undefined ? { app_fee: options.fee } : {}),
      });
      return id;
    },
  };
}

