/**
 * Encrypts staff authenticator secrets at rest (AES-GCM), with a key made from the Worker's
 * CONSOLE_KEY secret. A copy of the database alone can't produce sign-in codes.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

async function keyFrom(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`qrono-console:${secret}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function sealSecret(consoleKey: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(consoleKey), enc.encode(plain)));
  return `v1:${b64(iv)}:${b64(sealed)}`;
}

export async function openSecret(consoleKey: string, stored: string): Promise<string> {
  const [v, iv, data] = stored.split(":");
  if (v !== "v1" || !iv || !data) throw new Error("Unknown secret format");
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await keyFrom(consoleKey), unb64(data)));
}
