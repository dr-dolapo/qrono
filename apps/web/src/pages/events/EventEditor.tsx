import { useAuth } from "../../auth/AuthContext";
import { Menu } from "@base-ui/react/menu";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ApiError, STATUS_LABEL, api, type EventDetail, type Person } from "../../api";
import { AppShell, refreshComingUp } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { formatLongDate, formatShortClock, formatWhenWithZone } from "../../time";
import { LiveProgress, liveMeta } from "./LiveProgress";
import { openLiveScreenWindow } from "../../liveScreenWindow";
import { liveSchedule, liveView, timerTone, useLiveEvent, type LiveState } from "../../useLiveEvent";
import { ApprovalStamp, markStampSeen } from "./ApprovalStamp";
import { WrapCard, wrapSummary } from "./WrapCard";
import { AgendaSection } from "./AgendaSection";
import { GuestKey, guestNames } from "../../components/Who";
import { Chat, useBroadcastSignal, useChat } from "../../components/Chat";
import { EventDetailsForm } from "./EventDetailsForm";
import { LiveNow } from "./LiveNow";
import { HoldToEnd, LiveConsole } from "./LiveConsole";
import { MissingEmails } from "./MissingEmails";
import { useClock } from "../../useClock";
import { MemberPushdown } from "./MemberPushdown";
import { DeleteEvent } from "./DeleteEvent";
import { StatusRail } from "./StatusRail";
import { Skeleton } from "../../components/Skeleton";

/** Runs an API call that returns the updated event, and reports errors. */
export type Mutate = (path: string, method: string, body?: unknown) => Promise<EventDetail & { [k: string]: unknown }>;

/**
 * QR020 / QR021: an event's program. Drafts: the agenda, with the program's status in the rail.
 * Once approved (Admins and Planners): the live controls on top, the agenda, and the team chat
 * in the rail; while live, a LIVE banner replaces the menu.
 */
export function EventEditor() {
  const { eventId = "" } = useParams();
  // Opened from the Events list: its name, so the card can grow into this header before the rest loads.
  const peek = (useLocation().state as { peek?: { name: string } } | null)?.peek;
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);

  const load = useCallback(() => {
    api<EventDetail>(`/events/${eventId}`)
      .then(setDetail)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Couldn't load this event."));
  }, [eventId]);
  useEffect(load, [load]);

  // The team's people list, for Who and for people's status (Admins and Planners only).
  const [people, setPeople] = useState<Person[]>([]);
  const teamId = detail?.event.teamId;
  const canEdit = detail?.permissions.canEdit ?? false;
  const loadPeople = useCallback(() => {
    if (!teamId || !canEdit) return;
    api<{ people: Person[] }>(`/teams/${teamId}/people`)
      .then((r) => setPeople(r.people))
      .catch(() => undefined);
  }, [teamId, canEdit]);
  useEffect(loadPeople, [loadPeople]);

  // One live connection for the page: the live strip and broadcast alerts.
  const broadcastSignal = useBroadcastSignal();
  const liveActive = detail?.event.status === "approved" || detail?.event.status === "live";
  // Drafts are edited together: the same connection keeps everyone's screen up to date.
  const draftTogether = (detail?.event.status === "draft" || detail?.event.status === "review") && !!detail?.permissions.canManage;
  const { user } = useAuth();
  const [editors, setEditors] = useState<{ userId: string; name: string; taskId: string | null }[]>([]);
  const live = useLiveEvent(eventId, liveActive || draftTogether, (msg) => {
    if (msg.type === "broadcast" || msg.type === "broadcasts-changed") broadcastSignal.bump();
    // Someone changed the plan: show the new one straight away.
    if (msg.type === "plan-changed") load();
    if (msg.type === "presence") setEditors(msg.editors);
  });
  const others = editors.filter((e) => e.userId !== user?.id);
  const now = useClock().getTime() + live.clockOffset;
  // When the room says the status changed (went live, ended), refresh the page's data.
  const roomStatus = live.state?.event.status;
  useEffect(() => {
    if (roomStatus && detail && roomStatus !== detail.event.status) load();
  }, [roomStatus, detail, load]);

  // "That's a wrap": when the event ends while this page is open, the dots in the LIVE banner light
  // up one after another, then the banner gives way to a short summary.
  const [wrap, setWrap] = useState<{ state: LiveState; phase: "dots" | "card" } | null>(null);
  const lastRoomStatus = useRef(roomStatus);
  useEffect(() => {
    if (lastRoomStatus.current === "live" && roomStatus === "past" && live.state) setWrap({ state: live.state, phase: "dots" });
    lastRoomStatus.current = roomStatus;
  }, [roomStatus, live.state]);
  useEffect(() => {
    if (wrap?.phase !== "dots") return;
    const timer = window.setTimeout(() => setWrap((w) => w && { ...w, phase: "card" }), 3600);
    return () => window.clearTimeout(timer);
  }, [wrap?.phase]);

  // The approval stamp lands when you approve it here, or the first time you open it after
  // someone else approved it. It isn't kept on the page after that: the status says it.
  const [stamping, setStamping] = useState<{ name: string; at: string } | null>(null);
  const firstApproval = detail?.approvers.filter((a) => a.approvedAt).sort((a, b) => a.approvedAt!.localeCompare(b.approvedAt!))[0];
  useEffect(() => {
    if (detail?.event.status !== "approved" || !firstApproval?.approvedAt) return;
    if (!markStampSeen(detail.event.id)) return;
    setStamping({ name: firstApproval.name, at: firstApproval.approvedAt });
    // Once per event, when it first shows as approved.
  }, [detail?.event.id, detail?.event.status, firstApproval?.approvedAt]);

  // Several services on one day: "All" changes every service; a time's tab changes only that one.
  const [params] = useSearchParams();
  const scopeAll = !!detail?.group && params.get("for") !== "one";
  const detailRef = useRef(detail);
  detailRef.current = detail;

  const mutate: Mutate = useCallback(
    async (path, method, body) => {
      const sep = path.includes("?") ? "&" : "?";
      const before = detailRef.current;
      const res = await api<EventDetail & Record<string, unknown>>(`/events/${eventId}${path}${scopeAll ? `${sep}for=all` : ""}`, {
        method,
        body: body ?? (method === "DELETE" ? undefined : {}),
      });
      // Sending for review, approving and publishing on All: the other services at the same stage follow.
      if (scopeAll && method === "POST" && STATUS_PATHS.includes(path) && before?.group) {
        const others = before.group.services.filter((s) => s.eventId !== eventId && s.status === before.event.status);
        const failed: string[] = [];
        for (const s of others) {
          await api(`/events/${s.eventId}${path}`, { method: "POST", body: body ?? {} }).catch(() => failed.push(formatShortClock(s.startAt, before.event.timezone)));
        }
        if (failed.length) toast.error(`Couldn't do the same for ${failed.join(", ")}. Open ${failed.length === 1 ? "that service" : "those services"} to try again.`);
        const fresh = await api<EventDetail & Record<string, unknown>>(`/events/${eventId}`);
        setDetail(fresh);
        return fresh;
      }
      setDetail(res);
      return res;
    },
    [eventId, scopeAll],
  );

  if (loadError) {
    return (
      <AppShell>
        <Link to="/admin" className="back-link" viewTransition>
          ← Events
        </Link>
        <Alert>{loadError}</Alert>
      </AppShell>
    );
  }
  if (!detail) {
    // Laid out exactly like the loaded page (sidebar, date line, Agenda heading), so the
    // title the card grew into stays put when the rest arrives.
    return (
      <AppShell rail={<RailSkeleton />} railLined>
        <header className="event-head">
          <div className="page-title-row">
            <h1>
              <span className="title-pre">Event:</span>{" "}
              {peek ? <span style={{ viewTransitionName: "event-open" }}>{peek.name}</span> : <span className="skeleton-line is-title" />}
            </h1>
          </div>
          <p className="event-meta" aria-hidden="true">
            <span className="skeleton-line is-meta" />
          </p>
        </header>
        <section className="agenda-block is-loading" aria-busy="true">
          <div className="agenda-head">
            <h2>Agenda</h2>
          </div>
          <Skeleton />
        </section>
      </AppShell>
    );
  }

  // People taking part (not running it) get the pushdown once it's approved or live: one big
  // countdown, with Me, All and Messages. Admins and Planners keep the full page.
  if (liveActive && !detail.permissions.canManage) {
    return <MemberPushdown detail={detail} live={live} broadcastVersion={broadcastSignal.version} />;
  }

  const { event, permissions } = detail;
  const tz = event.timezone;
  const status = live.state?.event.status ?? event.status;
  // Approved and live programs, for Admins and Planners: controls in the middle, chat in the rail.
  const running = (event.status === "approved" || event.status === "live") && permissions.canManage;
  const chatInRail = (running || event.status === "past") && permissions.canManage;
  const isLive = status === "live" && permissions.canManage;
  // Item statuses as they happen (done items are crossed out on the agenda).
  const liveStatus = new Map((live.state?.tasks ?? []).map((t) => [t.id, t.status]));
  // Once it's live the plan's times are history: each item's time comes from what's actually
  // happening, and the item on now changes colour with the timer.
  const liveNow = status === "live" && live.state && live.state.event.status === "live" ? live.state : null;
  const schedule = liveNow ? liveSchedule(liveNow, now) : null;
  const tone = liveNow ? timerTone(liveView(liveNow, now).remainingMs, detail.team.liveWarningMinutes) : null;

  // Delete sits at the foot of the sidebar (drafts, and past events).
  const deleteButton = permissions.canDelete && (
    <DeleteEvent
      eventId={event.id}
      past={event.status === "past"}
      alsoIds={scopeAll && event.status === "draft" ? (detail.group?.services ?? []).filter((s) => s.eventId !== event.id && s.status === "draft").map((s) => s.eventId) : []}
    />
  );
  const rail = chatInRail ? (
    <>
      <EventChat eventId={event.id} timeZone={event.timezone} version={broadcastSignal.version} />
      {deleteButton}
    </>
  ) : (
    <>
      <StatusRail detail={detail} mutate={mutate} onApproved={(name, at) => {
          markStampSeen(event.id);
          setStamping({ name, at });
        }} />
      {deleteButton}
    </>
  );
  // Once approved, the name, description and start time are locked (everyone has been told them);
  // only a delay, from the live controls, can move the start.
  const detailsEditable = permissions.canEdit && (event.status === "draft" || event.status === "review");

  const wrapping = wrap?.phase === "dots" && permissions.canManage;
  const barState = wrapping ? wrap.state : live.state;
  const over = !!live.state && liveMeta(live.state, now).endsWith("over");
  const liveBar =
    // Stays until the event ends: nobody should wander off mid-event.
    isLive || wrapping ? (
      <header className={wrapping ? "live-bar live-bar-wrap" : "live-bar"} role="banner">
        <div className="live-bar-inner">
          <span className="live-bar-tag">
            <i aria-hidden="true" /> {wrapping ? "DONE" : "LIVE"}
          </span>
          <Logo size={26} wordmark={false} mood={wrapping ? "idle" : over ? "wide" : "look"} />
          <div className="live-bar-title">
            <span className="live-bar-name">{event.name}</span>
            {barState && <span className="live-bar-meta">{wrapping ? "That's a wrap" : liveMeta(barState, now)}</span>}
          </div>
          <span className="live-bar-grow" />
          {barState && barState.tasks.length > 0 && <LiveProgress state={barState} now={now} timeZone={tz} wrap={wrapping} />}
        </div>
      </header>
    ) : undefined;

  return (
    <AppShell rail={rail} railLined liveBar={liveBar}>
      {editingDetails && detailsEditable ? (
        <section className="settings-section">
          <div className="section-head">
            <h2>Event details</h2>
          </div>
          <EventDetailsForm
            initial={event}
            timeZone={event.timezone}
            canChangeZone={false}
            startLocked={event.status === "live"}
            submitLabel="Save details"
            onCancel={() => setEditingDetails(false)}
            onSubmit={async (values) => {
              await mutate("", "PATCH", values);
              refreshComingUp();
              setEditingDetails(false);
            }}
          />
        </section>
      ) : (
        <header className="event-head">
          <div className="page-title-row">
            <h1>
              <span className="title-pre">Event:</span> <span style={{ viewTransitionName: "event-open" }}>{event.name}</span>
            </h1>
            <div className="title-actions">
              {running && permissions.canRunLive && (
                <Link
                  className="screen-link"
                  to={`/command/${event.id}`}
                  target="_blank"
                  rel="noopener"
                  onClick={(e) => openLiveScreenWindow(e, event.id)}
                  aria-label="Open live screen in new window"
                >
                  <Icon name="screen" size={17} />
                  <span className="screen-tip" aria-hidden="true">
                    Open live screen in new window
                  </span>
                </Link>
              )}
              {detailsEditable && (
                <Menu.Root>
                  <Menu.Trigger className="button button-secondary button-small button-icon" aria-label="More actions">
                    <Icon name="dots" />
                  </Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Positioner sideOffset={6} align="end" className="popover-positioner">
                      <Menu.Popup className="menu">
                        <Menu.Item className="menu-item" onClick={() => setEditingDetails(true)}>
                          <Icon name="pencil" /> Edit details
                        </Menu.Item>
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.Root>
              )}
            </div>
          </div>
          <p className="event-meta">
            <span className={`status-pill status-${status}`}>{STATUS_LABEL[status]}</span>
            <span>
              {formatLongDate(event.startAt, tz)} · {formatWhenWithZone(event.startAt, event.endAt, tz, detail.tasks.length > 0)}
            </span>
            {detailsEditable && (
              <button type="button" className="edit-link" onClick={() => setEditingDetails(true)}>
                <Icon name="pencil" size={13} /> Edit details
              </button>
            )}
          </p>
          {event.description && <p className="event-description">{event.description}</p>}
        </header>
      )}

      {wrap?.phase === "card" && permissions.canManage && <WrapCard {...wrapSummary(wrap.state, tz)} onClose={() => setWrap(null)} />}
      {stamping && <ApprovalStamp name={stamping.name} at={stamping.at} timeZone={tz} onDone={() => setStamping(null)} />}

      {running ? (
        <LiveConsole detail={detail} state={live.state} setState={live.setState} now={now} />
      ) : (
        <LiveNow detail={detail} live={live} onStatusChange={load} />
      )}

      {/* A reminder before the event; once it's live, it's the last thing anyone needs. */}
      {permissions.canEdit && !isLive && <MissingEmails detail={detail} reloadPeople={loadPeople} reloadEvent={load} />}

      <section className="agenda-block" aria-labelledby="agenda-title">
        <div className="agenda-head">
          <h2 id="agenda-title">Agenda</h2>
        </div>
        {draftTogether && others.length > 0 && (
          <p className="editing-together" role="status">
            {others.map((o) => o.name).join(", ")} {others.length === 1 ? "is" : "are"} also editing this program. Changes show up for everyone as they're made.
          </p>
        )}
        {detail.group && <ServiceTabs group={detail.group} eventId={event.id} timeZone={tz} scopeAll={scopeAll} />}
        <AgendaSection
          detail={detail}
          mutate={mutate}
          people={people}
          reloadPeople={loadPeople}
          others={draftTogether ? others : []}
          onEditing={draftTogether ? live.sendEditing : undefined}
          liveStatus={liveStatus}
          liveTimes={schedule?.times}
          liveEndsAt={schedule?.endsAt ?? undefined}
          liveTone={tone}
          live={isLive}
          renderEnds={running ? (text) => <HoldToEnd endsText={text} eventId={event.id} onEnded={(s) => (live.setState(s), load())} /> : undefined}
        />
        {!isLive && <GuestKey names={guestNames(detail)} />}
      </section>

    </AppShell>
  );
}

/** The sidebar's shape while the event loads: grey stand-ins for its heading, status and button. */
function RailSkeleton() {
  return (
    <div className="rail-skeleton" aria-hidden="true">
      <span className="skeleton-line" style={{ width: 120 }} />
      <span className="skeleton-line is-title" style={{ width: 90 }} />
      <span className="skeleton-line" style={{ width: "90%" }} />
      <span className="skeleton-line" style={{ width: "70%" }} />
      <span className="skeleton-line is-button" />
    </div>
  );
}

function EventChat({ eventId, timeZone, version }: { eventId: string; timeZone: string; version: number }) {
  const { chat, reload } = useChat(eventId, version);
  return (
    <section className="rail-chat" aria-label="Team chat">
      <div className="rail-chat-head">
        <h2>Team chat</h2>
      </div>
      <Chat eventId={eventId} chat={chat} timeZone={timeZone} onChanged={reload} />
    </section>
  );
}

/** Status changes that, on All, are repeated for the other services. */
const STATUS_PATHS = ["/submit", "/approve", "/withdraw", "/publish"];

/**
 * Tabs for a day with several services: All (changes go to every service), then one tab per
 * start time (changes stay with that service). A dot marks a service that differs.
 */
function ServiceTabs({ group, eventId, timeZone, scopeAll }: { group: NonNullable<EventDetail["group"]>; eventId: string; timeZone: string; scopeAll: boolean }) {
  const allTarget = group.services.some((s) => s.eventId === eventId) && scopeAll ? eventId : group.services[0]!.eventId;
  const current = group.services.find((s) => s.eventId === eventId);
  return (
    <div className="service-tabs-wrap">
      <nav className="service-tabs" aria-label="Services">
        <Link to={`/admin/events/${allTarget}`} className={scopeAll ? "service-tab active" : "service-tab"} aria-current={scopeAll ? "page" : undefined}>
          All {group.services.length}
        </Link>
        {group.services.map((s) => {
          const on = !scopeAll && s.eventId === eventId;
          return (
            <Link key={s.eventId} to={`/admin/events/${s.eventId}?for=one`} className={on ? "service-tab active" : "service-tab"} aria-current={on ? "page" : undefined}>
              {formatShortClock(s.startAt, timeZone)}
              {s.status !== "draft" && <span className="service-tab-status">{STATUS_LABEL[s.status]}</span>}
              {s.differs && <i className="service-tab-dot" aria-label="differs from the others" />}
            </Link>
          );
        })}
      </nav>
      <p className="field-hint">
        {scopeAll
          ? "Changes here go to every service. Open a time to change just that one; a dot marks a service that differs."
          : `Changes here are for the ${current ? formatShortClock(current.startAt, timeZone) : ""} service only. The others keep theirs.`}
      </p>
    </div>
  );
}
