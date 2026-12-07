import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api, setAuthToken, setUnauthorizedHandler } from "./lib/api";
import { clearCache } from "./lib/cache";
import { clearSession, loadSession, saveSession } from "./lib/session";
import { clearSync } from "./lib/sync";
import type { SalesUser } from "./lib/types";

type Status = "loading" | "signedOut" | "signedIn";

interface AuthValue {
  status: Status;
  user: SalesUser | null;
  logIn(email: string, password: string): Promise<void>;
  logOut(): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<SalesUser | null>(null);
  const token = useRef<string | null>(null);

  const signOutLocally = useCallback(async () => {
    token.current = null;
    setAuthToken(null);
    await clearSession();
    // Nothing of this account stays on the phone.
    clearCache();
    clearSync();
    setUser(null);
    setStatus("signedOut");
  }, []);

  const refresh = useCallback(async () => {
    if (!token.current) return;
    const { user: fresh } = await api<{ user: SalesUser }>("/auth/me");
    setUser(fresh);
    await saveSession({ token: token.current, user: fresh });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOutLocally());
    return () => setUnauthorizedHandler(null);
  }, [signOutLocally]);

  // On launch: use the saved session straight away (works offline), then check it in the background.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadSession();
      if (cancelled) return;
      if (!saved) return setStatus("signedOut");
      token.current = saved.token;
      setAuthToken(saved.token);
      setUser(saved.user);
      setStatus("signedIn");
      refresh().catch(() => undefined);
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const logIn = useCallback(async (email: string, password: string) => {
    const res = await api<{ user: SalesUser; session?: { token: string } }>("/auth/login", { body: { email: email.trim(), password } });
    if (!res.session) throw new ApiError(500, "Login didn't return a session. Please update the app.");
    token.current = res.session.token;
    setAuthToken(res.session.token);
    await saveSession({ token: res.session.token, user: res.user });
    setUser(res.user);
    setStatus("signedIn");
  }, []);

  const logOut = useCallback(async () => {
    await api("/auth/logout", { body: {} }).catch(() => undefined);
    await signOutLocally();
  }, [signOutLocally]);

  const value = useMemo(() => ({ status, user, logIn, logOut, refresh }), [status, user, logIn, logOut, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function useUser(): SalesUser {
  const { user } = useAuth();
  if (!user) throw new Error("useUser while signed out");
  return user;
}
