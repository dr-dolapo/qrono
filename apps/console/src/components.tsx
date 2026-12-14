import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { NavLink, useNavigate, useSearchParams } from "react-router";
import { ROLE_LABEL, api, when, type StaffRole } from "./api";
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

/** Pages, and which roles see them (Owners see everything). */
const NAV: { to: string; label: string; ready: boolean; roles?: StaffRole[] }[] = [
  { to: "/", label: "Home", ready: true },
  { to: "/search", label: "Search", ready: true },
  { to: "/teams", label: "Teams", ready: true },
  { to: "/users", label: "People", ready: true },
  { to: "/payments", label: "Payments", ready: true, roles: ["billing"] },
  { to: "/operations", label: "Operations", ready: true, roles: ["ops"] },
  { to: "/numbers", label: "Numbers", ready: true, roles: ["owner"] },
  { to: "/data-requests", label: "Data requests", ready: true, roles: ["owner"] },
  { to: "/audit", label: "Audit log", ready: true, roles: ["owner"] },
  { to: "/staff", label: "Staff", ready: true, roles: ["owner"] },
];

export function can(roles: StaffRole[], ...needed: StaffRole[]): boolean {
  return roles.includes("owner") || needed.length === 0 || needed.some((r) => roles.includes(r));
}

/** The signed-in frame: sidebar with what's built (and what's coming), top bar, page. */
export function Shell({ crumbs, children }: { crumbs: string; children: ReactNode }) {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const staff = me!.staff!;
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
          {NAV.filter((n) => !n.roles || can(staff.roles, ...n.roles)).map((n) =>
            n.ready ? (
              <NavLink key={n.to} to={n.to} end={n.to === "/"} className="nav-item">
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
          <TopSearch />
          <span className="muted small">All actions are recorded</span>
        </header>
        <div className="page">{children}</div>
      </div>
    </div>
  );
}

/** The search box in the top bar. "/" jumps to it from anywhere. */
function TopSearch() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) {
        e.preventDefault();
        box.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (q.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  }
  return (
    <form className="top-search" role="search" onSubmit={submit}>
      <input ref={box} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search teams, people, events, payments" aria-label="Search" />
      <kbd>/</kbd>
    </form>
  );
}

export function Pill({ tone = "plain", children }: { tone?: "ok" | "warn" | "bad" | "plain" | "staff"; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

const STATUS: Record<string, [string, "ok" | "warn" | "bad" | "plain" | "staff"]> = {
  trialing: ["Trial", "staff"],
  active: ["Active", "ok"],
  past_due: ["Payment due", "warn"],
  read_only: ["Read-only", "bad"],
};
export function StatusPill({ status }: { status: string | null }) {
  if (!status) return <Pill>No plan</Pill>;
  const [label, tone] = STATUS[status] ?? [status, "plain"];
  return <Pill tone={tone}>{label}</Pill>;
}

/** ₦10,000 */
export function naira(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

/** "14 Dec 2026" */
export function day(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
}

/** "3 days ago", "in 18 days", "today" */
export function relative(iso: string | null | undefined): string {
  if (!iso) return "—";
  const days = Math.round((Date.parse(iso) - Date.now()) / 86_400_000);
  if (days === 0) return "today";
  if (days === -1) return "yesterday";
  if (days === 1) return "tomorrow";
  return days < 0 ? `${-days} days ago` : `in ${days} days`;
}

export function Loading() {
  return <p className="muted">Loading…</p>;
}

/**
 * An action that changes a customer's account: says what will happen, asks why
 * (the reason goes in the audit log), then runs it.
 */
export function ActionDialog({
  title,
  intro,
  confirm,
  children,
  run,
  onClose,
  onDone,
  needsReason = true,
}: {
  title: string;
  intro: ReactNode;
  confirm: string;
  children?: ReactNode;
  run: (reason: string) => Promise<unknown>;
  onClose: () => void;
  onDone: (result: unknown) => void;
  needsReason?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await run(reason.trim()));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "That didn't work. Try again.");
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onCancel={onClose}>
      <form onSubmit={submit}>
        <h2>{title}</h2>
        <div className="muted dialog-intro">{intro}</div>
        <div className="form">
          {children}
          {needsReason && (
            <label>
              Why? This goes in the audit log.
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required minLength={3} maxLength={500} placeholder="e.g. Pastor called support, invite went to spam" />
            </label>
          )}
        </div>
        <Alert>{error}</Alert>
        <div className="row dialog-buttons">
          <button type="button" className="button" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy || (needsReason && reason.trim().length < 3)}>
            {busy ? "Working…" : confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}
