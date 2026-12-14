import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import { ROLE_LABEL, api, when } from "./api";
import { useAuth } from "./auth";

export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="23" fill="#17112B" />
      <circle cx="49" cy="47" r="27" fill="none" stroke="#A97BFF" strokeWidth="10" />
      <ellipse cx="41" cy="45" rx="5.5" ry="7.5" fill="#fff" />
      <ellipse cx="57" cy="45" rx="5.5" ry="7.5" fill="#fff" />
      <line x1="68" y1="66" x2="80" y2="78" stroke="#A97BFF" strokeWidth="11" strokeLinecap="round" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <Mark />
      <div>
        <div className="brand-name">Qrono</div>
        <div className="brand-tag">Console · staff only</div>
      </div>
    </div>
  );
}

/** Sign-in pages: one centred card. */
export function AuthCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <Brand />
        <h1>{title}</h1>
        {intro && <p className="muted">{intro}</p>}
        {children}
      </div>
      <p className="auth-foot">For Qrono staff. Every sign-in is recorded.</p>
    </main>
  );
}

export function Alert({ kind = "error", children }: { kind?: "error" | "info" | "success"; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

const NAV: { to: string; label: string; ready: boolean; owner?: boolean }[] = [
  { to: "/", label: "Home", ready: true },
  { to: "/search", label: "Search", ready: false },
  { to: "/teams", label: "Teams", ready: false },
  { to: "/users", label: "Users", ready: false },
  { to: "/payments", label: "Payments", ready: false },
  { to: "/operations", label: "Operations", ready: false },
  { to: "/numbers", label: "Numbers", ready: false },
  { to: "/audit", label: "Audit log", ready: true, owner: true },
  { to: "/staff", label: "Staff", ready: false, owner: true },
];

/** The signed-in frame: sidebar with what's built (and what's coming), top bar, page. */
export function Shell({ crumbs, children }: { crumbs: string; children: ReactNode }) {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const staff = me!.staff!;
  const owner = staff.roles.includes("owner");
  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    await refresh();
    navigate("/sign-in", { replace: true });
  }
  return (
    <div className="shell">
      <aside className="side">
        <Brand />
        <nav aria-label="Console">
          {NAV.filter((n) => !n.owner || owner).map((n) =>
            n.ready ? (
              <NavLink key={n.to} to={n.to} end className="nav-item">
                {n.label}
              </NavLink>
            ) : (
              <span key={n.to} className="nav-item nav-soon" title="Coming in the next phase">
                {n.label}
                <small>soon</small>
              </span>
            ),
          )}
        </nav>
        <div className="side-me">
          <div className="side-name">
            {staff.firstName} {staff.lastName}
          </div>
          <div className="muted small">
            {staff.roles.map((r) => ROLE_LABEL[r]).join(", ")}
            {me?.sessionEndsAt && <> · session ends {when(me.sessionEndsAt)}</>}
          </div>
          <button type="button" className="link" onClick={signOut}>
            Sign out
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <span className="muted">{crumbs}</span>
          <span className="top-grow" />
          <span className="muted small">All actions are recorded</span>
        </header>
        <div className="page">{children}</div>
      </div>
    </div>
  );
}
