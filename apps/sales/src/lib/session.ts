import * as SecureStore from "expo-secure-store";
import type { SalesUser } from "./types";

/** Kept between launches. The token sits in the Android Keystore. */
export interface StoredSession {
  token: string;
  user: SalesUser;
}

const KEY = "qrono.sales.session";

export async function loadSession(): Promise<StoredSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export async function saveSession(session: StoredSession): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
}
