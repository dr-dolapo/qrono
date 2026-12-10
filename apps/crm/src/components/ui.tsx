import clsx from "clsx";
import { Children, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import { STAGE_LABEL, type Stage } from "../api";
import { useAuth, useMe } from "../auth";

interface FieldBase {
  label: string;
  error?: string;
  hint?: ReactNode;
}

function FieldShell({ id, label, error, hint, children }: FieldBase & { id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, error, hint, value, onChange, ...input }: FieldBase & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} {...input} />
    </FieldShell>
  );
}

export function TextArea({ label, error, hint, value, onChange, ...input }: FieldBase & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} rows={3} {...input} />
    </FieldShell>
  );
}

export function SelectField({ label, error, hint, value, onChange, children, ...input }: FieldBase & Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} {...input}>
        {children}
      </select>
    </FieldShell>
  );
}

export function Checkbox({ label, checked, onChange, error }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; error?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label className="checkbox" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={error ? true : undefined} />
        <span>{label}</span>
      </label>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

export function Alert({ kind = "error", children }: { kind?: "error" | "success" | "info"; children: ReactNode }) {
  if (Children.toArray(children).length === 0) return null;
  return (
    <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Submit({ busy, children, className }: { busy: boolean; children: string; className?: string }) {
  return (
    <button type="submit" className={clsx("button button-primary", className)} disabled={busy} aria-busy={busy}>
      {busy ? "Please wait…" : children}
    </button>
  );
}

export function StagePill({ stage }: { stage: Stage }) {
  return <span className={`pill pill-${stage}`}>{STAGE_LABEL[stage]}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** Card layout for the pages before logging in. */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <p className="brand">
          <img src="/favicon.svg" alt="" width={28} height={28} /> Qrono <span>Sales</span>
        </p>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}

type NavItem = { to: string; label: string; icon: string; end: boolean; who: "all" | "leaders" | "boss"; tab: boolean };
const NAV: NavItem[] = [
  { to: "/", label: "Home", icon: "M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", end: true, who: "all", tab: true },
  { to: "/prospects", label: "Prospects", icon: "M4 6h16M4 12h16M4 18h10", end: false, who: "all", tab: true },
  { to: "/claims", label: "Claims", icon: "M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z", end: false, who: "all", tab: true },
  { to: "/commission", label: "Commission", icon: "M12 3v18M16.5 7.5c-.8-1.3-2.5-2-4.5-2-2.5 0-4.5 1.2-4.5 3.2 0 4.6 9 2.4 9 7 0 2-2 3.3-4.5 3.3-2.2 0-4-.9-4.8-2.4", end: false, who: "all", tab: false },
  { to: "/pool", label: "Unassigned", icon: "M4 7h16M6 7v12h12V7M9 4h6", end: false, who: "leaders", tab: false },
  { to: "/reports", label: "Reports", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2", end: false, who: "leaders", tab: false },
  { to: "/enterprise", label: "Enterprise", icon: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6", end: false, who: "boss", tab: false },
  { to: "/team", label: "Team", icon: "M9 8.5a3.5 3.5 0 1 1 0 .01M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 5.2a3.3 3.3 0 0 1 0 6.6M18 14.8c1.9.7 3.1 2.5 3.5 5.2", end: false, who: "leaders", tab: true },
  { to: "/me", label: "Me", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c.8-4 4-6 8-6s7.2 2 8 6", end: false, who: "all", tab: true },
];

/** The signed-in layout: a top bar and, on phones, a tab bar along the bottom. */
export function Shell({ title, back, action, children }: { title: string; back?: string; action?: ReactNode; children: ReactNode }) {
  const { user } = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const nav = NAV.filter((n) => n.who === "all" || (n.who === "leaders" && user.role !== "fsa") || (n.who === "boss" && user.role === "head_of_sales"));
  return (
    <div className="shell">
      <aside className="sidebar">
        <p className="brand">
          <img src="/favicon.svg" alt="" width={26} height={26} /> Qrono <span>Sales</span>
        </p>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="side-link">
            <Icon d={n.icon} /> {n.label}
          </NavLink>
        ))}
        <button
          type="button"
          className="side-link side-logout"
          onClick={async () => {
            await logout();
            navigate("/login", { replace: true });
          }}
        >
          Log out
        </button>
      </aside>
      <div className="main">
        <header className="topbar">
          {back && (
            <Link to={back} className="back" aria-label="Back">
              <Icon d="m15 18-6-6 6-6" />
            </Link>
          )}
          <h1>{title}</h1>
          <span className="grow" />
          {action}
        </header>
        <main className="content">{children}</main>
      </div>
      <nav className="tabbar" aria-label="Main">
        {nav.filter((n) => n.tab).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="tab">
            <Icon d={n.icon} size={22} />
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
