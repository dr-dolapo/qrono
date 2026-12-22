import { Link, useParams } from "react-router";
import { type SupportAccess, when } from "../api";
import { Alert, Loading, Pill, Shell, day } from "../components";
import { useLoad } from "../load";

interface EventsData {
  access: SupportAccess;
  events: { id: string; name: string; status: string; startAt: string; endAt: string; items: number; people: number }[];
}

interface EventData {
  access: SupportAccess;
  event: { id: string; name: string; description: string | null; status: string; startAt: string; endAt: string; timezone: string; progression: string };
  approvers: { name: string; approvedAt: string | null }[];
  stages: {
    id: string | null;
    name: string;
    venue: string | null;
    items: {
      id: string;
      title: string;
      description: string | null;
      startsAt: string | null;
      minutes: number;
      status: string;
      people: { name: string; response: string | null }[];
      comments: { author: string; body: string; at: string }[];
    }[];
  }[];
  broadcasts: { body: string; audience: string; at: string; sender: string }[];
}

const STATUS_LABEL: Record<string, string> = { draft: "Draft", pending_approval: "Waiting for approval", approved: "Approved", live: "Live", past: "Past" };
const RESPONSE: Record<string, string> = { acknowledged: "Confirmed", declined: "Declined", pending: "Not answered" };

/** Read only, while support access is open: the banner says so, and nothing here changes anything. */
function Banner({ access, teamId }: { access: SupportAccess; teamId: string }) {
  return (
    <div className="viewing" role="status">
      <b>Viewing as customer · read only</b>
      <span>
        Support access until {when(access.endsAt)}. Every page you open here is recorded.
      </span>
      <Link to={`/teams/${teamId}`}>Back to the team</Link>
    </div>
  );
}

function Closed({ error, teamId }: { error: unknown; teamId: string }) {
  return (
    <Alert kind="info">
      {error === "support_access_required" ? (
        <>
          Your support access has ended or isn't open. <Link to={`/teams/${teamId}`}>Open it from the team page</Link> to look inside.
        </>
      ) : (
        String(error)
      )}
    </Alert>
  );
}

export function CustomerEvents() {
  const { id } = useParams();
  const { data, error } = useLoad<EventsData>(`/teams/${id}/customer`);
  return (
    <Shell crumbs="Teams / View as customer">
      {data && <Banner access={data.access} teamId={id!} />}
      {error && <Closed error={error.includes("support access") ? "support_access_required" : error} teamId={id!} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          <h1>Events</h1>
          <p className="muted lede">What the team's Admins see on their Events page.</p>
          <div className="card table-card">
            <table className="table">
              <thead>
                <tr><th>Event</th><th>When</th><th>Status</th><th>Items</th><th>People</th></tr>
              </thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={e.id}>
                    <td><Link to={`/teams/${id}/customer/events/${e.id}`}>{e.name}</Link></td>
                    <td className="nowrap">{when(e.startAt)}</td>
                    <td><Pill tone={e.status === "live" ? "staff" : "plain"}>{STATUS_LABEL[e.status] ?? e.status}</Pill></td>
                    <td>{e.items}</td>
                    <td>{e.people}</td>
                  </tr>
                ))}
                {data.events.length === 0 && <tr><td colSpan={5} className="muted">No events yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}

export function CustomerEvent() {
  const { id, eventId } = useParams();
  const { data, error } = useLoad<EventData>(`/teams/${id}/customer/events/${eventId}`);
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: data?.event.timezone ?? "Africa/Lagos" }).toUpperCase() : "—");
  return (
    <Shell crumbs="Teams / View as customer / Event">
      {data && <Banner access={data.access} teamId={id!} />}
      {error && <Closed error={error.includes("support access") ? "support_access_required" : error} teamId={id!} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="head">
            <div className="head-main">
              <div className="head-title">
                <h1>{data.event.name}</h1>
                <Pill tone={data.event.status === "live" ? "staff" : "plain"}>{STATUS_LABEL[data.event.status] ?? data.event.status}</Pill>
              </div>
              <div className="muted small">
                {day(data.event.startAt)}, {time(data.event.startAt)} to {time(data.event.endAt)} · {data.event.progression === "auto" ? "moves on by itself" : "moved on by the Controller"}
                {data.approvers.length > 0 && <> · approvers: {data.approvers.map((a) => `${a.name}${a.approvedAt ? " (approved)" : ""}`).join(", ")}</>}
              </div>
              {data.event.description && <p className="small">{data.event.description}</p>}
            </div>
            <Link className="button" to={`/teams/${id}/customer`}>
              All events
            </Link>
          </div>
          <div className="split">
            <div className="stack">
              {data.stages.map((s) => (
                <section key={s.id ?? "loose"} className="card">
                  <h2>
                    {s.name}
                    {s.venue && <span className="muted"> · {s.venue}</span>}
                  </h2>
                  {s.items.length === 0 ? (
                    <p className="empty">No items.</p>
                  ) : (
                    <ol className="program">
                      {s.items.map((t) => (
                        <li key={t.id}>
                          <span className="program-time">{time(t.startsAt)}</span>
                          <div>
                            <b>{t.title}</b> <span className="muted small">{t.minutes} min</span>
                            {t.status !== "upcoming" && <> <Pill tone={t.status === "in_progress" ? "staff" : "plain"}>{t.status.replace("_", " ")}</Pill></>}
                            {t.description && <div className="small muted">{t.description}</div>}
                            {t.people.length > 0 && (
                              <div className="small">
                                {t.people.map((p) => `${p.name}${p.response && p.response !== "acknowledged" ? ` (${RESPONSE[p.response] ?? p.response})` : ""}`).join(", ")}
                              </div>
                            )}
                            {t.comments.map((m, i) => (
                              <div key={i} className="comment small">
                                <b>{m.author}</b> <span className="muted">{when(m.at)}</span>
                                <div>{m.body}</div>
                              </div>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              ))}
            </div>
            <section className="card">
              <h2>Broadcasts</h2>
              {data.broadcasts.length === 0 ? (
                <p className="empty">None sent.</p>
              ) : (
                <div className="history">
                  {data.broadcasts.map((b, i) => (
                    <div key={i}>
                      <span className="when">{when(b.at)}</span>
                      <span>
                        <b>{b.sender}</b> to {b.audience}: {b.body}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </Shell>
  );
}

