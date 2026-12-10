import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, STAGES, STAGE_LABEL, api, naira, relative, shortDate, type Dashboard as Data } from "../api";
import { Alert, Empty, Shell } from "../components/ui";

/** Share the agent code (the phone's share sheet where there is one, otherwise copy it). */
export async function shareCode(code: string) {
  const text = `When you sign up for Qrono at app.qrono.co.uk, choose “A Qrono field agent” and enter my code: ${code}`;
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return;
    }
  } catch {
    return; // Cancelled the share sheet.
  }
  await navigator.clipboard?.writeText(code).catch(() => undefined);
  toast.success(`Copied ${code}`);
}

/** PRD §12.7: My sales (and, for leaders, team totals). */
export function Dashboard() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Data>("/dashboard")
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load your dashboard."));
  }, []);

  if (!data) {
    return (
      <Shell title="Home">
        {error ? <Alert>{error}</Alert> : <div className="page-loading" aria-busy="true" />}
      </Shell>
    );
  }

  const rate = data.conversion.rate === null ? "—" : `${Math.round(data.conversion.rate * 100)}%`;
  return (
    <Shell
      title={`Hello, ${data.me.firstName}`}
      action={
        <Link to="/prospects/new" className="button button-primary button-small">
          + New lead
        </Link>
      }
    >
      <section className="code-card" aria-label="Your agent code">
        <div>
          <p className="label">Your agent code</p>
          <p className="code">{data.me.agentCode}</p>
          <p className="muted small">Churches enter it when they sign up, so you're credited.</p>
        </div>
        <button type="button" className="button button-secondary button-small" onClick={() => shareCode(data.me.agentCode)}>
          Share
        </button>
      </section>

      <section className="section">
        <h2>My pipeline</h2>
        <div className="stage-grid">
          {STAGES.map((s) => (
            <Link key={s} to={`/prospects?stage=${s}&owner=me`} className={`stage-tile tile-${s}`}>
              <span className="n">{data.counts[s]}</span>
              <span>{STAGE_LABEL[s]}</span>
            </Link>
          ))}
        </div>
        <div className="stat-row">
          <div className="stat">
            <span className="n">{naira(data.revenue.monthKobo)}</span>
            <span>Credited this month</span>
          </div>
          <div className="stat">
            <span className="n">{naira(data.revenue.totalKobo)}</span>
            <span>Credited in total</span>
          </div>
          {data.commission && (
            <Link to="/commission" className="stat stat-link">
              <span className="n">{naira(data.commission.monthKobo)}</span>
              <span>Commission this month</span>
            </Link>
          )}
          <div className="stat">
            <span className="n">{rate}</span>
            <span>
              Trials paid ({data.conversion.paid} of {data.conversion.trialsStarted})
            </span>
          </div>
        </div>
      </section>

      <section className="section">
        <h2>Follow-ups due</h2>
        {data.followUps.length === 0 ? (
          <Empty>Nothing due today.{data.upcomingFollowUps ? ` ${data.upcomingFollowUps} coming up this week.` : ""}</Empty>
        ) : (
          <ul className="list">
            {data.followUps.map((f) => (
              <li key={f.id}>
                <Link to={`/prospects/${f.prospect.id}`} className="row">
                  <span className="row-main">
                    <strong>{f.prospect.name}</strong>
                    <span className="muted">{f.body || "Follow up"}</span>
                  </span>
                  <span className={f.overdue ? "due overdue" : "due"}>{f.overdue ? `Overdue (${shortDate(f.dueAt)})` : "Today"}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section">
        <h2>Trials ending soon</h2>
        {data.trialsEndingSoon.length === 0 ? (
          <Empty>No trials end in the next 3 days.</Empty>
        ) : (
          <ul className="list">
            {data.trialsEndingSoon.map((t) => (
              <li key={t.id}>
                <Link to={`/prospects/${t.id}`} className="row">
                  <span className="row-main">
                    <strong>{t.name}</strong>
                    <span className="muted">Help them choose a plan</span>
                  </span>
                  <span className="due">Ends {relative(t.trialEndsAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.waitingForContact.length > 0 && (
        <section className="section">
          <h2>Waiting for the church</h2>
          <p className="muted small">You started these trials, but the church's contact hasn't chosen a password yet.</p>
          <ul className="list">
            {data.waitingForContact.map((w) => (
              <li key={w.id}>
                <Link to={`/prospects/${w.id}`} className="row">
                  <span className="row-main">
                    <strong>{w.name}</strong>
                    <span className="muted">Link sent {relative(w.since)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.team && (
        <section className="section">
          <h2>{data.me.role === "head_of_sales" ? "Everyone" : "My team"}</h2>
          <p className="muted small">{data.team.people} people. Counts include your own prospects.</p>
          <div className="stage-grid">
            {STAGES.map((s) => (
              <Link key={s} to={`/prospects?stage=${s}`} className={`stage-tile tile-${s}`}>
                <span className="n">{data.team!.counts[s]}</span>
                <span>{STAGE_LABEL[s]}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </Shell>
  );
}
