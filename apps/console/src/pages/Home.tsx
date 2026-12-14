import { Link } from "react-router";
import type { Me } from "../api";
import { useAuth } from "../auth";
import { Alert, Shell } from "../components";

const NEXT = [
  ["Search", "Find a team, a person, an event or a payment from one box."],
  ["Team and User pages", "A team's plan, usage, members, payments and emails; a person's teams, sign-ins and devices."],
  ["Payments", "Pending, failed and unmatched payments, and every Paystack webhook."],
  ["Operations", "Live events that look stuck, background jobs, and failed emails."],
];

export function Home() {
  const { me } = useAuth();
  const staff = me!.staff!;
  const owner = staff.roles.includes("owner");
  return (
    <Shell crumbs="Home">
      <h1>Hello, {staff.firstName}</h1>
      <p className="muted lede">The Console is set up, and everything you do here is recorded.</p>
      {me?.security && (!me.security.twoStep || !me.security.access) && <ProtectionNote security={me.security} />}
      {me?.recoveryCodesLeft !== undefined && me.recoveryCodesLeft <= 3 && (
        <Alert kind="info">
          You have {me.recoveryCodesLeft} recovery {me.recoveryCodesLeft === 1 ? "code" : "codes"} left. Ask for new ones before they run out.
        </Alert>
      )}
      <div className="cards">
        <section className="card">
          <h2>Coming next</h2>
          <ul className="next">
            {NEXT.map(([t, d]) => (
              <li key={t}>
                <b>{t}</b>
                <span className="muted">{d}</span>
              </li>
            ))}
          </ul>
        </section>
        {owner && (
          <section className="card">
            <h2>Audit log</h2>
            <p className="muted">Every sign-in, and later every view and action, with who, when, from where and why.</p>
            <Link className="button" to="/audit">
              Open the audit log
            </Link>
          </section>
        )}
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
