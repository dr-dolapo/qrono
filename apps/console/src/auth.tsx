import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { ApiError, api, type Me } from "./api";

interface AuthValue {
  /** undefined while loading. */
  me: Me | undefined;
  /** The Console can't be used at all (e.g. Cloudflare Access isn't set up yet). */
  blocked: ApiError | null;
  refresh: () => Promise<Me | undefined>;
  setMe: (me: Me) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [blocked, setBlocked] = useState<ApiError | null>(null);
  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>("/auth/me");
      setMe(m);
      setBlocked(null);
      return m;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 503)) setBlocked(err);
      else setMe({ staff: null, stage: null });
      return undefined;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const signedOut = () => setMe({ staff: null, stage: null, signedOut: true });
    window.addEventListener("console-signed-out", signedOut);
    return () => window.removeEventListener("console-signed-out", signedOut);
  }, [refresh]);
  return <AuthContext.Provider value={{ me, blocked, refresh, setMe }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}

/** Signed in all the way, or off to the right sign-in step. */
export function RequireStaff({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const location = useLocation();
  if (me === undefined) return <div className="page-loading" aria-busy="true" />;
  if (me.stage === "setup") return <Navigate to="/sign-in/setup" replace />;
  if (me.stage === "password") return <Navigate to="/sign-in/code" replace />;
  if (me.stage !== "full") {
    const note = me.signedOut ? "You were signed out after 30 minutes without use. Sign in again to carry on." : undefined;
    return <Navigate to="/sign-in" replace state={{ from: location.pathname, signedOut: note }} />;
  }
  return <>{children}</>;
}
