/** One release number everywhere (docs/RELEASES.md): the API says its own, and records each app's. */
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

describe("release versions", () => {
  it("answers with the API's release, on every response and in the health check", async () => {
    const t = createTestEnv();
    const res = await new Browser(t.env).get("/api/health");
    expect(res.json.version).toBe(VERSION);
    expect(res.headers.get("X-Qrono-Version")).toBe(VERSION);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("records which app and release each session uses, and ignores anything else", async () => {
    const t = createTestEnv();
    const ada = new Browser(t.env);
    const as = (client: string) => ({ "X-Qrono-Client": client });
    await ada.request("POST", "/api/auth/signup", { firstName: "Ada", lastName: "Test", email: "ada@example.com", password: "correct horse battery" }, as("web 1.1.0"));
    await ada.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
    const client = () => (t.sqlite.prepare("SELECT client FROM sessions").get() as { client: string | null }).client;
    expect(client()).toBe("web 1.1.0");
    // After an update, the next request says so.
    await ada.request("GET", "/api/auth/me", undefined, as("web 1.1.2"));
    await new Promise((r) => setTimeout(r, 20));
    expect(client()).toBe("web 1.1.2");
    // Not a Qrono app: kept as it was.
    await ada.request("GET", "/api/auth/me", undefined, as("<script>"));
    await new Promise((r) => setTimeout(r, 20));
    expect(client()).toBe("web 1.1.2");
    // A phone app gets its session as a token, not a cookie.
    const login = await new Browser(t.env).request("POST", "/api/auth/login", { email: "ada@example.com", password: "correct horse battery" }, as("android 1.1.0 (38)"));
    expect(login.json.session?.token).toBeTruthy();
  });
});
