import clsx from "clsx";
import { useEffect, useState, type CSSProperties } from "react";
import { Link, useSearchParams, useViewTransitionState } from "react-router";
import { ApiError, STATUS_LABEL, api, type EventSummary } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell } from "../../components/AppShell";
import { AvatarStack } from "../../components/Avatar";
import { Alert } from "../../components/Form";
import { RollingText } from "../../components/RollingText";
import { useSegmentPill } from "../../components/useSegmentPill";
import { Icon } from "../../components/Icon";
import { Notice } from "../../components/Notice";
import { Skeleton } from "../../components/Skeleton";
import { storage } from "../../storage";
import { useClock } from "../../useClock";
import { formatDayMonth, formatDuration, formatTime, toZonedInput } from "../../time";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

/** "in 2 h 05 min" for the next event when it's today-ish; nothing further out. */
function startsIn(startAt: string, now: Date): string | null {
  const mins = Math.ceil((Date.parse(startAt) - now.getTime()) / 60_000);
  if (mins > 24 * 60) return null;
  if (mins <= 0) return "starting now";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `in ${h} h ${String(m).padStart(2, "0")} min` : `in ${m} min`;
}

/** "Ran 2 h 08 min · 8 min over" from when it actually started and ended. */
function ranLine(e: EventSummary): string {
  if (!e.ran) return "Ended";
  const took = minutesBetween(e.ran.startAt, e.ran.endAt);
  const diff = took - minutesBetween(e.startAt, e.endAt);
  const verdict = diff === 0 ? "on time" : diff > 0 ? `${formatDuration(diff)} over` : `${formatDuration(-diff)} early`;
  return `Ran ${formatDuration(took)} · ${verdict}`;
}

/** The day heading on the left of the timeline: "Dec 12" over "Saturday" (or Today / Tomorrow). */
function dayHeading(iso: string, timeZone: string, now: Date) {
  const key = toZonedInput(iso, timeZone).slice(0, 10);
  const today = toZonedInput(now.toISOString(), timeZone).slice(0, 10);
  const tomorrow = toZonedInput(new Date(now.getTime() + 86_400_000).toISOString(), timeZone).slice(0, 10);
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" });
  const weekday = key === today ? "Today" : key === tomorrow ? "Tomorrow" : d.toLocaleDateString("en-US", { timeZone, weekday: "long" });
  const year = d.toLocaleDateString("en-US", { timeZone, year: "numeric" });
  return { key, date: year === String(now.getFullYear()) ? date : `${date}, ${year}`, weekday };
}

/** The start time, big: "7:30" with "AM" beside it (no suffix on a 24-hour clock). */
function splitTime(iso: string, timeZone: string) {
  const t = formatTime(iso, timeZone);
  const m = t.match(/^(.*?)\s*([AP]M)$/i);
  return m ? { clock: m[1]!, suffix: m[2]!.toUpperCase() } : { clock: t, suffix: "" };
}

/** The event last opened from the list, so going back can shrink its page into the same card. */
let lastOpened: string | null = null;

function EventCard({ e, countdown, returning }: { e: EventSummary; countdown: string | null; returning: boolean }) {
  const to = `/admin/events/${e.id}`;
  // Opening an event moves its name into the page's title (a view transition); going back moves it home.
  const opening = useViewTransitionState(to);
  const morph = opening || (returning && lastOpened === e.id);
  const past = e.status === "past";
  const extra = e.participantCount - Math.min(3, e.faces.length);
  const start = splitTime(e.startAt, e.timezone);
  const sub = e.status === "live" ? <span className="tl-live">On now</span> : countdown ? <span className="tl-soon">Starts <RollingText text={countdown} /></span> : null;
  return (
    <Link
      className="tl-card"
      to={to}
      viewTransition
      state={{ peek: { name: e.name } }}
      onClick={() => (lastOpened = e.id)}
    >
      <span className="tl-card-main">
        <span className="tl-name" style={morph ? { viewTransitionName: "event-open" } : undefined}>
          {e.name}
        </span>
        {sub && <span className="tl-sub">{sub}</span>}
        {e.myPart && (
          <span className="tl-mine">
            {past ? "You were on" : "You're on"}: {e.myPart.title}
            {e.myPart.count > 1 && ` +${e.myPart.count - 1}`}
          </span>
        )}
        <span className="tl-meta">
          {past ? (
            <span className="status-pill status-past">Done</span>
          ) : (
            <span className={`status-pill status-${e.status}`}>{e.awaitingMyApproval ? "Needs your approval" : STATUS_LABEL[e.status]}</span>
          )}
          <span className="tl-line">
            <Icon name={past ? "clock" : "calendar"} size={15} />
            {past ? ranLine(e) : e.taskCount ? plural(e.taskCount, "item") : "No agenda yet"}
          </span>
          {!past && e.taskCount > 0 && (
            <span className="tl-line">
              <Icon name="people" size={15} />
              {plural(e.participantCount, "person", "people")}
            </span>
          )}
          {e.faces.length > 0 && (
            <span className="tl-faces">
              <AvatarStack names={e.faces} />
              {extra > 0 && <span aria-hidden="true">+{extra}</span>}
              <span className="visually-hidden">{plural(e.participantCount, "person", "people")} on the program</span>
            </span>
          )}
        </span>
      </span>
      <span className="tl-when">
        <span className="tl-start">
          <b>{start.clock}</b>
          {start.suffix && <span>{start.suffix}</span>}
        </span>
        {e.taskCount > 0 && <span className="tl-end">to {formatTime(e.endAt, e.timezone)}</span>}
      </span>
    </Link>
  );
}

/** Upcoming and Past, as a timeline: day on the left, a dashed line, the day's events on the right. */
function Timeline({ events, now, countdownFor }: { events: EventSummary[]; now: Date; countdownFor: string | null }) {
  const returning = useViewTransitionState("/admin");
  const days: { key: string; date: string; weekday: string; events: EventSummary[] }[] = [];
  for (const e of events) {
    const h = dayHeading(e.startAt, e.timezone, now);
    const last = days.at(-1);
    if (last?.key === h.key) last.events.push(e);
    else days.push({ ...h, events: [e] });
  }
  return (
    <ol className="timeline">
      {days.map((d, i) => (
        // Days arrive one after another, top to bottom (capped, so a long list doesn't drag).
        <li key={d.key} className="tl-day" style={{ "--i": Math.min(i, 8) } as CSSProperties}>
          <h2 className="tl-date">
            <span>{d.date}</span>
            <span>{d.weekday}</span>
          </h2>
          <span className="tl-rule" aria-hidden="true" />
          <ul className="tl-events">
            {d.events.map((e) => (
              <li key={e.id}>
                <EventCard e={e} returning={returning} countdown={e.id === countdownFor ? startsIn(e.startAt, now) : null} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** The team's events, Luma-style: Upcoming or Past, as a timeline. */
export function EventsList() {
  const { currentTeam } = useAuth();
  const now = useClock();
  const [params, setParams] = useSearchParams();
  const tab: "upcoming" | "past" = params.get("show") === "past" ? "past" : "upcoming";
  const [data, setData] = useState<{ canCreate: boolean; events: EventSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(storage.get("qrono.dismissedApprovals") ?? "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener("qrono:events-changed", bump);
    return () => window.removeEventListener("qrono:events-changed", bump);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<{ canCreate: boolean; events: EventSummary[] }>(`/teams/${currentTeam!.id}/events`)
      .then((d) => !cancelled && setData(d))
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Couldn't load events."));
    return () => {
      cancelled = true;
    };
  }, [currentTeam, version]);

  useEffect(() => setData(null), [currentTeam]);

  const events = data?.events ?? [];
  const upcoming = events.filter((e) => e.status !== "past");
  const past = events.filter((e) => e.status === "past").reverse();
  const waiting = events.filter((e) => e.awaitingMyApproval && !dismissed.includes(e.id));
  const next = upcoming.find((e) => e.status !== "live");
  const shown = tab === "past" ? past : upcoming;

  const dismiss = () => {
    const nextDismissed = [...dismissed, ...waiting.map((e) => e.id)];
    setDismissed(nextDismissed);
    storage.set("qrono.dismissedApprovals", JSON.stringify(nextDismissed));
  };
  const pill = useSegmentPill<HTMLDivElement>(tab);
  const show = (t: "upcoming" | "past") => setParams(t === "past" ? { show: "past" } : {}, { replace: true });

  return (
    <AppShell>
      <div className="page-title-row tl-head">
        <h1>Events</h1>
        <div ref={pill} className="segmented" role="tablist" aria-label="Which events">
          {(["upcoming", "past"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} aria-controls="events-panel" className={clsx("segment", tab === t && "is-on")} onClick={() => show(t)}>
              {t === "upcoming" ? "Upcoming" : "Past"}
            </button>
          ))}
        </div>
      </div>
      <Alert>{error}</Alert>

      {waiting.length > 0 && tab === "upcoming" && (
        <Notice
          title={`${plural(waiting.length, "program is", "programs are")} waiting for your approval`}
          action={
            <button type="button" className="button button-soft" onClick={dismiss}>
              Dismiss
            </button>
          }
        >
          {waiting.map((e, i) => (
            <span key={e.id}>
              {i > 0 && ", "}
              <Link className="text-link" to={`/admin/events/${e.id}`}>
                {e.name} on {formatDayMonth(e.startAt, e.timezone)}
              </Link>
            </span>
          ))}
        </Notice>
      )}

      <div id="events-panel" role="tabpanel" key={tab} className="tl-panel">
        {!data && !error && <Skeleton />}
        {data && shown.length === 0 && (
          <div className="tl-empty">
            <span className="tl-empty-icon" aria-hidden="true">
              <Icon name={tab === "past" ? "clock" : "calendar"} size={22} />
            </span>
            <h2>{tab === "past" ? "No past events yet" : "Nothing coming up"}</h2>
            <p>
              {tab === "past"
                ? "Once an event has run, it's kept here with how long it actually took."
                : data.canCreate
                  ? "Create an event, then build its agenda and choose who runs each part."
                  : "Events you're part of will appear here."}
            </p>
            {tab === "upcoming" && data.canCreate && (
              <Link className="button button-primary button-auto" to="/admin/events/new">
                <Icon name="plus" /> New event
              </Link>
            )}
          </div>
        )}
        {shown.length > 0 && <Timeline events={shown} now={now} countdownFor={tab === "upcoming" ? (next?.id ?? null) : null} />}
      </div>
    </AppShell>
  );
}
