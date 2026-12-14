/**
 * The internal Console, Phase 0 (PRD §13): staff sign-in with a password and an authenticator
 * code, recovery codes, sessions, Cloudflare Access and the audit log nobody can change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAccessKeys } from "../src/console/access";
import { stepAt, totpCode } from "../src/console/totp";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

const CONSOLE = "http://localhost:5175";
const OWNER = "dolapo@qrono.co.uk";
const PASSWORD = "a long staff password";
let t: ReturnType<typeof createTestEnv>;

/** A browser on the Console's own address. */
class Staff extends Browser {
  call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.request(method, `/api/console${path}`, body, { Origin: CONSOLE, ...headers });
  }
  get2 = (path: string, headers?: Record<string, string>) => this.call("GET", path, undefined, headers);
  post2 = (path: string, body: unknown = {}, headers?: Record<string, string>) => this.call("POST", path, body, headers);
}

async function setPassword(b: Staff, email = OWNER, password = PASSWORD) {
  await b.post2("/auth/forgot-password", { email });
  return b.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password });
}

/** Signs in for the first time, setting up the authenticator. Returns the secret and recovery codes. */
async function firstSignIn(b: Staff) {
  await setPassword(b);
  expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD })).json).toEqual({ next: "setup" });
  const setup = await b.get2("/auth/setup");
  const res = await b.post2("/auth/setup", { code: await totpCode(setup.json.secret, stepAt(Date.now())) });
  expect(res.status).toBe(200);
  return { secret: setup.json.secret as string, recoveryCodes: res.json.recoveryCodes as string[] };
}

beforeEach(() => {
  t = createTestEnv();
  t.env.CONSOLE_ORIGIN = CONSOLE;
  t.env.CONSOLE_KEY = "test-console-key";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAccessKeys();
});

describe("signing in (PRD §13.3)", () => {
  it("starts with the Owner, who chooses a password from an emailed link", async () => {
    const b = new Staff(t.env);
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD })).status).toBe(401);
    await b.post2("/auth/forgot-password", { email: OWNER });
    const mail = t.emails.at(-1)!;
    expect(mail).toMatchObject({ to: OWNER, subject: "Choose your Qrono Console password" });
    expect(mail.text).toContain(`${CONSOLE}/set-password?token=`);
    const token = tokenFromEmail(mail);
    expect((await b.post2("/auth/set-password", { token, password: "too short" })).status).toBe(400);
    expect((await b.post2("/auth/set-password", { token, password: PASSWORD })).json).toEqual({ passwordSet: true, email: OWNER });
    // The link works once.
    expect((await b.post2("/auth/set-password", { token, password: PASSWORD })).status).toBe(400);
    // Nobody else gets an email, and the answer is the same.
    expect((await b.post2("/auth/forgot-password", { email: "someone@else.com" })).json).toEqual({ sent: true });
    expect(t.emails.filter((e) => e.to === "someone@else.com")).toHaveLength(0);
  });

  it("needs an authenticator set up on the first sign-in, and shows recovery codes once", async () => {
    const b = new Staff(t.env);
    await setPassword(b);
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD })).json).toEqual({ next: "setup" });
    // Part-way signed in can do nothing else.
    expect((await b.get2("/audit")).status).toBe(401);
    expect((await b.get2("/auth/me")).json).toMatchObject({ stage: "setup" });
    const setup = await b.get2("/auth/setup");
    expect(setup.json.uri).toMatch(/^otpauth:\/\/totp\/Qrono%20Console%3Adolapo%40qrono\.co\.uk\?secret=[A-Z2-7]{32}&issuer=Qrono%20Console/);
    // The secret is stored sealed, never as it is.
    const stored = t.sqlite.prepare("SELECT totp_secret FROM staff_users WHERE email = ?").get(OWNER) as { totp_secret: string };
    expect(stored.totp_secret).toMatch(/^v1:/);
    expect(stored.totp_secret).not.toContain(setup.json.secret);
    // Asking again gives the same secret, until it's confirmed.
    expect((await b.get2("/auth/setup")).json.secret).toBe(setup.json.secret);
    expect((await b.post2("/auth/setup", { code: "000000" })).json.code).toBe("wrong_code");
    const ok = await b.post2("/auth/setup", { code: await totpCode(setup.json.secret, stepAt(Date.now())) });
    expect(ok.json.staff).toMatchObject({ email: OWNER, roles: ["owner"] });
    expect(ok.json.recoveryCodes).toHaveLength(10);
    expect(ok.json.recoveryCodes[0]).toMatch(/^[ADFHJKMNPRTUVWXY4679]{4}-[ADFHJKMNPRTUVWXY4679]{4}$/);
    expect((await b.get2("/auth/me")).json).toMatchObject({ stage: "full", recoveryCodesLeft: 10 });
  });

  it("signs in with a password and a code; a code can't be used twice", async () => {
    const first = new Staff(t.env);
    const { secret } = await firstSignIn(first);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 90_000);
    const b = new Staff(t.env);
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD })).json).toEqual({ next: "code" });
    expect((await b.get2("/audit")).status).toBe(401);
    const code = await totpCode(secret, stepAt(Date.now()));
    expect((await b.post2("/auth/code", { code })).status).toBe(200);
    expect((await b.get2("/auth/me")).json.stage).toBe("full");

    const again = new Staff(t.env);
    await again.post2("/auth/login", { email: OWNER, password: PASSWORD });
    expect((await again.post2("/auth/code", { code })).json.code).toBe("wrong_code");
  });

  it("takes a recovery code once, instead of the authenticator", async () => {
    const { recoveryCodes } = await firstSignIn(new Staff(t.env));
    const b = new Staff(t.env);
    await b.post2("/auth/login", { email: OWNER, password: PASSWORD });
    const res = await b.post2("/auth/code", { recoveryCode: recoveryCodes[3]!.toLowerCase().replace("-", " ") });
    expect(res.json.recoveryCodesLeft).toBe(9);
    const c = new Staff(t.env);
    await c.post2("/auth/login", { email: OWNER, password: PASSWORD });
    expect((await c.post2("/auth/code", { recoveryCode: recoveryCodes[3] })).status).toBe(400);
  });

  it("pauses after too many wrong codes, and ends that half-finished sign-in", async () => {
    await firstSignIn(new Staff(t.env));
    const b = new Staff(t.env);
    await b.post2("/auth/login", { email: OWNER, password: PASSWORD });
    for (let i = 0; i < 4; i++) expect((await b.post2("/auth/code", { code: "123456" })).status).toBe(400);
    expect((await b.post2("/auth/code", { code: "123456" })).status).toBe(429);
    expect((await b.get2("/auth/me")).json.staff).toBeNull();
  });

  it("ends sessions after 30 minutes without use, and when the account is removed", async () => {
    const b = new Staff(t.env);
    await firstSignIn(b);
    t.sqlite.prepare("UPDATE staff_sessions SET last_used_at = ?").run(new Date(Date.now() - 31 * 60_000).toISOString());
    expect((await b.get2("/auth/me")).json.staff).toBeNull();
    expect(t.sqlite.prepare("SELECT COUNT(*) AS n FROM staff_sessions").get()).toEqual({ n: 0 });

    const c = new Staff(t.env);
    await c.post2("/auth/login", { email: OWNER, password: PASSWORD });
    t.sqlite.prepare("UPDATE staff_users SET status = 'removed'").run();
    expect((await c.get2("/auth/me")).json.staff).toBeNull();
    expect((await new Staff(t.env).post2("/auth/login", { email: OWNER, password: PASSWORD })).status).toBe(401);
  });

  it("can only be called from the Console's own address", async () => {
    const b = new Staff(t.env);
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD }, { Origin: "http://localhost:5173" })).status).toBe(403);
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD }, { Origin: "http://localhost:5174" })).status).toBe(403);
  });
});

describe("the audit log", () => {
  it("records sign-ins and failures, shows them to Owners, and can't be changed", async () => {
    const b = new Staff(t.env);
    await setPassword(b);
    await b.post2("/auth/login", { email: OWNER, password: "wrong password!" });
    await firstSignIn(b);
    const res = await b.get2("/audit");
    expect(res.status).toBe(200);
    expect(res.json.entries.map((e: any) => e.action)).toEqual([
      "auth.signed_in",
      "auth.two_step_set_up",
      "auth.password_set",
      "auth.password_link_sent",
      "auth.password_failed",
      "auth.password_set",
      "auth.password_link_sent",
    ]);
    expect(res.json.entries[0]).toMatchObject({ staff: "Dolapo Amusan", after: { with: "authenticator" } });
    expect(() => t.sqlite.prepare("UPDATE staff_audit_log SET action = 'x'").run()).toThrow(/cannot be changed/);
    expect(() => t.sqlite.prepare("DELETE FROM staff_audit_log").run()).toThrow(/cannot be changed/);
  });

  it("is for Owners only", async () => {
    const b = new Staff(t.env);
    await firstSignIn(b);
    t.sqlite.prepare("UPDATE staff_users SET roles = 'support'").run();
    expect((await b.get2("/audit")).status).toBe(403);
  });
});

describe("Cloudflare Access (the door before the door)", () => {
  const TEAM = "qrono";
  const AUD = "aud-console-123";
  let keys: CryptoKeyPair;
  const b64url = (bytes: Uint8Array | string) =>
    btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  async function accessToken(claims: Record<string, unknown>) {
    const header = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
    const body = b64url(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}.cloudflareaccess.com`, exp: Math.floor(Date.now() / 1000) + 600, email: OWNER, ...claims }));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(`${header}.${body}`)));
    return `${header}.${body}.${b64url(sig)}`;
  }

  beforeEach(async () => {
    keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url) === `https://${TEAM}.cloudflareaccess.com/cdn-cgi/access/certs` ? new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1" }] })) : new Response("no", { status: 404 }),
      ),
    );
    t.env.CONSOLE_ACCESS_TEAM = TEAM;
    t.env.CONSOLE_ACCESS_AUD = AUD;
  });

  it("turns away anything that didn't come through Access", async () => {
    const b = new Staff(t.env);
    expect((await b.get2("/auth/me")).json.code).toBe("access_required");
    expect((await b.get2("/auth/me", { "Cf-Access-Jwt-Assertion": "nonsense" })).status).toBe(403);
    expect((await b.get2("/auth/me", { "Cf-Access-Jwt-Assertion": await accessToken({ aud: ["another-app"] }) })).status).toBe(403);
    expect((await b.get2("/auth/me", { "Cf-Access-Jwt-Assertion": await accessToken({ exp: Math.floor(Date.now() / 1000) - 600 }) })).status).toBe(403);
    const ok = await b.get2("/auth/me", { "Cf-Access-Jwt-Assertion": await accessToken({}) });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ staff: null, accessEmail: OWNER });
  });

  it("only lets the person Access let in sign in as themselves", async () => {
    const b = new Staff(t.env);
    const as = (email: string) => accessToken({ email }).then((jwt) => ({ "Cf-Access-Jwt-Assertion": jwt }));
    await b.post2("/auth/forgot-password", { email: OWNER }, await as(OWNER));
    await b.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password: PASSWORD }, await as(OWNER));
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD }, await as("intruder@gmail.com"))).json.code).toBe("access_email_mismatch");
    expect((await b.post2("/auth/login", { email: OWNER, password: PASSWORD }, await as(OWNER))).json).toEqual({ next: "setup" });
    // The session follows the Access email: someone else behind Access can't use it.
    expect((await b.get2("/auth/me", await as("intruder@gmail.com"))).json.staff).toBeNull();
  });

  it("keeps the Console shut in production until Access is set up", async () => {
    t.env.CONSOLE_ACCESS_TEAM = undefined;
    t.env.CONSOLE_ACCESS_AUD = undefined;
    t.env.APP_ENV = "production";
    const res = await new Staff(t.env).get2("/auth/me");
    expect(res.status).toBe(503);
    expect(res.json.code).toBe("access_not_configured");
  });
});
