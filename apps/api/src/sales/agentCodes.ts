/**
 * Sales agent codes (PRD §12.2): 6 characters from a 20-character alphabet with no look-alikes
 * (no 0/O/Q, 1/I/L, 2/Z, 3/E, 5/S, 8/B, C or G). 20^6 = 64 million codes for at most 1,000 agents,
 * so a random guess almost never matches a real code.
 */
export const AGENT_CODE_ALPHABET = "ADFHJKMNPRTUVWXY4679";
export const AGENT_CODE_LENGTH = 6;

const VALID = new RegExp(`^[${AGENT_CODE_ALPHABET}]{${AGENT_CODE_LENGTH}}$`);

/**
 * The code as stored: capitals, with spaces and dashes ignored, so "k7m-9tx" and "K7M9TX" are
 * the same. Returns null if it can't be a code.
 */
export function normalizeAgentCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, "");
  return VALID.test(code) ? code : null;
}

/** A random code. Callers check it isn't taken (or retired) before using it. */
export function randomAgentCode(): string {
  let code = "";
  while (code.length < AGENT_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(AGENT_CODE_LENGTH * 2))) {
      // 240 is the largest multiple of 20 under 256: rejecting bytes above it keeps every character equally likely.
      if (byte < 240 && code.length < AGENT_CODE_LENGTH) code += AGENT_CODE_ALPHABET[byte % 20];
    }
  }
  return code;
}

/** A code no one has, or has ever had. */
export async function newAgentCode(db: D1Database): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = randomAgentCode();
    const taken = await db
      .prepare("SELECT 1 FROM sales_users WHERE agent_code = ? UNION ALL SELECT 1 FROM retired_agent_codes WHERE agent_code = ?")
      .bind(code, code)
      .first();
    if (!taken) return code;
  }
  throw new Error("Couldn't find a free agent code");
}

/** The active sales agent with this code, if any. */
export async function findAgent(db: D1Database, code: string): Promise<{ id: string; first_name: string; last_name: string } | null> {
  return db
    .prepare("SELECT id, first_name, last_name FROM sales_users WHERE agent_code = ? AND status = 'active'")
    .bind(code)
    .first<{ id: string; first_name: string; last_name: string }>();
}

/** "Tunde A.": enough for a church to recognise their agent, without showing their full name. */
export const agentDisplayName = (a: { first_name: string; last_name: string }) =>
  a.last_name.trim() ? `${a.first_name} ${a.last_name.trim().charAt(0).toUpperCase()}.` : a.first_name;
