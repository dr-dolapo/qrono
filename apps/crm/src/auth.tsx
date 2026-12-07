import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { ApiError, api, type SalesUser } from "./api";

interface Me {
  user: SalesUser;
  reportsTo: { id: string; name: string } | null;
  cities: { id: string; name: string; state: string }[];
}

interface AuthState {
  /** undefined while the first check is in flight. */
  me: Me | null | undefined;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>("/auth/me"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setMe(null);
      else setMe((m) => (m === undefined ? null : m));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const logout = useCallback(async () => {
    await api("/auth/logout", { body: {} }).catch(() => undefined);
    setMe(null);
  }, []);
  const value = useMemo(() => ({ me, refresh, logout }), [me, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** The signed-in sales user (only use inside <RequireLogin>). */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error("useMe outside RequireLogin");
  return me;
}

export function RequireLogin({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const location = useLocation();
  if (me === undefined) return <div className="page-loading" aria-busy="true" />;
  if (me === null) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <>{children}</>;
}
