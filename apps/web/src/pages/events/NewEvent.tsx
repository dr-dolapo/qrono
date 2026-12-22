import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { ApiError, api, serviceWord, type RegularOccurrence, type RegularServicesResponse, type SettingsResponse } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell, refreshComingUp } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { Icon } from "../../components/Icon";
import { timesLabel } from "../../components/RegularServicesFields";
import { EventDetailsForm } from "./EventDetailsForm";
import { Skeleton } from "../../components/Skeleton";
import { formatLongDate } from "../../time";

/**
 * QR019 / QR022: create a draft event (Admins and Planners). When the team has regular
 * services, the next of each comes first: one click plans it, with every service that day
 * as one program. "A different event" opens the usual form.
 */
export function NewEvent() {
  const { currentTeam } = useAuth();
  const navigate = useNavigate();
  const teamId = currentTeam!.id;
  // The team's usual start time, if it has one. The form waits for it so it can be filled in.
  const [defaultTime, setDefaultTime] = useState<string | null | undefined>(undefined);
  const [regular, setRegular] = useState<RegularServicesResponse | null | undefined>(undefined);
  const [choosing, setChoosing] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<SettingsResponse>(`/teams/${teamId}/settings`)
      .then((r) => setDefaultTime(r.settings?.defaultStartTime ?? null))
      .catch(() => setDefaultTime(null));
    api<RegularServicesResponse>(`/teams/${teamId}/regular-services`)
      .then(setRegular)
      .catch(() => setRegular(null));
  }, [teamId]);
  if (currentTeam!.role === "member") return <Navigate to="/admin" replace />;

  // The next date of each regular service, soonest first.
  const seen = new Set<string>();
  const next = (regular?.upcoming ?? []).filter((o) => !seen.has(o.serviceId) && seen.add(o.serviceId)).slice(0, 4);
  const showChooser = choosing && next.length > 0;
  const word = serviceWord(regular?.organisationType ?? currentTeam!.organisationType);

  async function plan(o: RegularOccurrence) {
    if (o.eventId) return navigate(`/admin/events/${o.eventId}`);
    setBusy(`${o.serviceId}|${o.date}`);
    setError(null);
    try {
      const res = await api<{ event: { id: string } }>(`/teams/${teamId}/events`, {
        body: { name: o.name, startAt: o.startAts[0], alsoAt: o.startAts.slice(1), regularServiceId: o.serviceId },
      });
      refreshComingUp();
      navigate(`/admin/events/${res.event.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the event. Check your connection and try again.");
      setBusy(null);
    }
  }

  return (
    <AppShell>
      <Link to="/admin" className="back-link">
        ← Events
      </Link>
      <h1 className="with-back">New event</h1>
      {defaultTime === undefined || regular === undefined ? (
        <div className="form-card">
          <Skeleton />
        </div>
      ) : showChooser ? (
        <div className="next-services">
          <p className="page-intro">Your regular {word}s, soonest first.</p>
          <Alert>{error}</Alert>
          <ul className="next-service-list">
            {next.map((o, i) => {
              const key = `${o.serviceId}|${o.date}`;
              return (
                <li key={key}>
                  <button type="button" className={i === 0 ? "next-service is-next" : "next-service"} onClick={() => void plan(o)} disabled={busy !== null}>
                    <Icon name="repeat" />
                    <span className="next-service-text">
                      <span className="next-service-name">
                        {o.name}
                        {i === 0 && <span className="rs-pill">Next</span>}
                        {o.startAts.length > 1 && <span className="rs-pill rs-pill-quiet">{o.startAts.length} {word}s</span>}
                      </span>
                      <span className="next-service-when">
                        {formatLongDate(o.startAts[0]!, currentTeam!.timezone)} · {timesLabel(o.times)}
                        {o.eventId ? " · Already planned" : ""}
                      </span>
                    </span>
                    <span className="next-service-go">{busy === key ? "Creating…" : o.eventId ? "Open" : <Icon name="chevron" className="chevron-right" />}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="next-service other" onClick={() => setChoosing(false)}>
            <Icon name="calendar" />
            <span className="next-service-text">
              <span className="next-service-name">A different event</span>
              <span className="next-service-when">Any day and time: a conference, a wedding, a vigil</span>
            </span>
            <Icon name="chevron" className="chevron-right" />
          </button>
        </div>
      ) : (
        <>
          <p className="page-intro">You'll build the agenda and choose who runs each part next. The event stays a draft until you send it for review.</p>
          {next.length > 0 && (
            <button type="button" className="link-button back-to-regular" onClick={() => setChoosing(true)}>
              ← Your regular {word}s
            </button>
          )}
          <div className="form-card">
            <EventDetailsForm
              defaultTime={defaultTime}
              timeZone={currentTeam!.timezone}
              canChangeZone
              submitLabel="Create draft event"
              onSubmit={async (values) => {
                const res = await api<{ event: { id: string } }>(`/teams/${teamId}/events`, { body: values });
                refreshComingUp();
                navigate(`/admin/events/${res.event.id}`, { replace: true });
              }}
            />
          </div>
        </>
      )}
    </AppShell>
  );
}
