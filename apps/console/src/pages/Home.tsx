import { Link } from "react-router";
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
      <p className="muted lede">The Console is set up: you're signed in with your password and authenticator, and everything you do here is recorded.</p>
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
