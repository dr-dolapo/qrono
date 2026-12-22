/**
 * Cloudflare Access sits in front of console.qrono.co.uk (PRD §13.3): only listed staff emails
 * get past it, and it adds a signed token (Cf-Access-Jwt-Assertion) to every request. The API
 * checks that token itself, so the Console can't be reached around Access (e.g. through the
 * Worker's own address).
 */
interface Jwk extends JsonWebKey {
  kid: string;
}
let certs: { team: string; keys: Jwk[]; fetchedAt: number } | null = null;
const CERTS_TTL_MS = 60 * 60 * 1000;

const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(unb64url(s)));

async function signingKeys(team: string, force = false): Promise<Jwk[]> {
  if (!force && certs && certs.team === team && Date.now() - certs.fetchedAt < CERTS_TTL_MS) return certs.keys;
  const res = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Couldn't fetch Cloudflare Access keys (${res.status})`);
  const body = (await res.json()) as { keys?: Jwk[] };
  certs = { team, keys: body.keys ?? [], fetchedAt: Date.now() };
  return certs.keys;
}

/** For tests: forget the cached keys. */
export function forgetAccessKeys() {
  certs = null;
}

/** The email Access let through, if the token is genuine, current and for this application; otherwise null. */
export async function verifyAccessToken(token: string | undefined, team: string, aud: string, now = Date.now()): Promise<string | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let claims: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };
  try {
    header = json(parts[0]!);
    claims = json(parts[1]!);
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;
  let jwk = (await signingKeys(team)).find((k) => k.kid === header.kid);
  // Access rotates its keys: try once more with fresh ones.
  if (!jwk) jwk = (await signingKeys(team, true)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { ...jwk, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const seconds = now / 1000;
  if (!auds.includes(aud)) return null;
  if (claims.iss !== `https://${team}.cloudflareaccess.com`) return null;
  if (!claims.exp || claims.exp < seconds - 30) return null;
  if (claims.nbf && claims.nbf > seconds + 30) return null;
  return claims.email?.toLowerCase() ?? null;
}
