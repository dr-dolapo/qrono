import { Link } from "react-router";
import type { Me, StaffRole } from "../api";
import { useAuth } from "../auth";
import { Alert, Shell, can } from "../components";

const PAGES: { to: string; title: string; what: string; roles?: StaffRole[] }[] = [
  { to: "/search", title: "Search", what: "A team, a person, an event or a Paystack reference, from one box. Press / anywhere." },
  { to: "/teams", title: "Teams", what: "Plan, standing, people, payments and history. Extend a trial, give a plan free, or open support access to see inside." },
  { to: "/users", title: "People", what: "Their teams and sign-ins. Resend emails, or sign them out everywhere." },
  { to: "/payments", title: "Payments", what: "Money in, and payments that didn't go through cleanly. Re-check with Paystack.", roles: ["billing"] },
  { to: "/operations", title: "Operations", what: "Events left live, and how the background jobs are doing.", roles: ["ops"] },
  { to: "/numbers", title: "Numbers", what: "Revenue, paying teams, trial conversion and new teams each week.", roles: ["owner"] },
  { to: "/data-requests", title: "Data requests", what: "Copies of people's data and account deletions, answered within 30 days.", roles: ["owner"] },
  { to: "/staff", title: "Staff", what: "Who can sign in here, and their roles.", roles: ["owner"] },
  { to: "/audit", title: "Audit log", what: "Every sign-in, view and action, with who, when and why.", roles: ["owner"] },
];

export function Home() {
  const { me } = useAuth();
  const staff = me!.staff!;
  return (
    <Shell crumbs="Home">
      <h1>Hello, {staff.firstName}</h1>
      <p className="muted lede">Look after customers' accounts here. Everything you open or change is recorded.</p>
      {me?.security && (!me.security.twoStep || !me.security.access) && <ProtectionNote security={me.security} />}
      {me?.recoveryCodesLeft !== undefined && me.recoveryCodesLeft <= 3 && (
        <Alert kind="info">
          You have {me.recoveryCodesLeft} recovery {me.recoveryCodesLeft === 1 ? "code" : "codes"} left. Ask for new ones before they run out.
        </Alert>
      )}
      <div className="cards">
        {PAGES.filter((p) => !p.roles || can(staff.roles, ...p.roles)).map((p) => (
          <Link key={p.to} to={p.to} className="card home-link">
            <h2>{p.title}</h2>
            <p className="muted">{p.what}</p>
          </Link>
        ))}
      </div>
    </Shell>
  );
}

/** Owners: the extra sign-in protection that's off, and when to turn it back on. */
function ProtectionNote({ security: s }: { security: NonNullable<Me["security"]> }) {
  const off = [!s.twoStep && "two-step sign-in", !s.access && "Cloudflare Access"].filter(Boolean).join(" and ");
  const by = new Date(`${s.reviewBy}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className={`alert ${s.due ? "alert-error" : "alert-info"}`} role="status">
      <b>{s.due ? "Time to turn the extra protection back on." : `${off[0]!.toUpperCase()}${off.slice(1)} ${!s.twoStep && !s.access ? "are" : "is"} off for now.`}</b>{" "}
      Turn {s.due ? off : "them"} back on by {by}, or when {s.staffLimit} staff can sign in (now {s.staffCount}), whichever comes first. You'll get a reminder email
      then.
    </div>
  );
}
