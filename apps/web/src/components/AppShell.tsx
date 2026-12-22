import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { ROLE_LABEL } from "../api";
import { useAuth } from "../auth/AuthContext";
import { billingDate, daysUntil, useBilling } from "../billing";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { VERSION } from "../version";

/** Call after creating, editing or deleting an event so the Events timeline refetches. */
export function refreshComingUp() {
  window.dispatchEvent(new Event("qrono:events-changed"));
}

/** After a release, a tab that's been open a while offers to load the new version. */
function NewVersionBar() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    const onNew = (e: Event) => setNext((e as CustomEvent<string>).detail);
    window.addEventListener("qrono:new-version", onNew);
    return () => window.removeEventListener("qrono:new-version", onNew);
  }, []);
  if (!next) return null;
  return (
    <div className="new-version" role="status">
      <span>Qrono {next} is out.</span>
      <button type="button" className="button button-small button-secondary" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>
  );
}

function HelpMenu() {
  return (
    <Popover.Root>
      <Popover.Trigger className="top-icon" aria-label="Help">
        <Icon name="help" size={18} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="end" className="popover-positioner">
          <Popover.Popup className="popover popover-wide">
            <Popover.Title className="popover-title">How Qrono works</Popover.Title>
            <ol className="help-steps">
              <li><strong>Plan.</strong> Create an event, then add each item: what, how long, and who.</li>
              <li><strong>Review.</strong> Send the program to an Admin. Nobody is emailed yet.</li>
              <li><strong>Approve.</strong> Everyone on the program gets their part by email, and anyone new is invited to the team.</li>
              <li><strong>Run it.</strong> Open the live view or command centre on the day to move through the items.</li>
            </ol>
            <p className="help-version">
              Qrono {VERSION} ·{" "}
              <a href={`mailto:support@qrono.co.uk?subject=${encodeURIComponent(`Help with Qrono ${VERSION} (web)`)}&body=${encodeURIComponent(`\n\n—\nQrono ${VERSION}, web\n${navigator.userAgent}`)}`}>Contact support</a>
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Where the team stands with billing, on every page for Admins and Planners (PRD §11):
 * trial days left, an unpaid renewal, or read-only. Members don't see billing.
 */
function BillingBanner({ teamId, isAdmin }: { teamId: string; isAdmin: boolean }) {
  const { summary } = useBilling(teamId);
  if (!summary) return null;
  const s = summary.subscription;
  const action = isAdmin ? (
    <Link to="/admin/billing" className="billing-banner-link">
      {s.state === "trialing" ? "Choose a plan" : "Go to Billing"}
    </Link>
  ) : (
    <span className="billing-banner-note">An Admin can sort this out on the Billing page.</span>
  );
  if (s.state === "trialing") {
    const days = daysUntil(s.trialEndsAt);
    // Quiet until the last few days.
    if (days > 3) return null;
    return (
      <div className="billing-banner" role="status">
        <Icon name="clock" /> <span>{days <= 1 ? "Your free trial ends today." : `Your free trial ends in ${days} days.`}</span> {action}
      </div>
    );
  }
  if (s.state === "past_due") {
    return (
      <div className="billing-banner is-warning" role="status">
        <Icon name="warn" /> <span>Your renewal hasn't been paid. Pay by {billingDate(s.until!)} to keep planning.</span> {action}
      </div>
    );
  }
  if (s.state === "read_only") {
    return (
      <div className="billing-banner is-danger" role="status">
        <Icon name="warn" />{" "}
        <span>
          {s.reason === "trial_ended" ? "Your free trial has ended." : s.reason === "cancelled" ? "Your subscription has ended." : "Your renewal wasn't paid."} The team is
          read-only until a plan is chosen. Nothing has been deleted.
        </span>{" "}
        {action}
      </div>
    );
  }
  return null;
}

/**
 * The signed-in admin area: a top menu (logo, Events, People, Settings, then New event, help,
 * team and account), the page, and an optional right rail.
 */
export function AppShell({
  children,
  rail,
  railLined = false,
  wide = false,
  liveBar,
}: {
  children: ReactNode;
  rail?: ReactNode;
  railLined?: boolean;
  wide?: boolean;
  /** While an event is live: a LIVE banner in place of the menu, so nobody wanders off mid-event. */
  liveBar?: ReactNode;
}) {
  const { user, teams, currentTeam, setCurrentTeam, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const activeTeams = teams.filter((t) => t.status === "active");
  const onPeoplePage = pathname.startsWith("/admin/people");
  const onSettingsPage = pathname.startsWith("/admin/settings");
  const onBillingPage = pathname.startsWith("/admin/billing");
  const onEvents = !onPeoplePage && !onSettingsPage && !onBillingPage;
  const canSeeBilling = currentTeam?.role === "approver" || currentTeam?.role === "admin";
  const fullName = `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim();

  const teamPill = (
    <>
      <Icon name="people" /> <span className="team-pill-name">{currentTeam?.name}</span>
      {activeTeams.length > 1 && <Icon name="chevron" size={14} />}
    </>
  );

  return (
    <div className="app-frame">
      {liveBar ?? (
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/admin" className="topbar-logo" aria-label="Qrono home">
            <Logo size={26} />
          </Link>
          <nav className="top-nav" aria-label="Main">
            <NavLink to="/admin" className={() => clsx("top-nav-item", onEvents && "active")} aria-current={onEvents ? "page" : undefined} end>
              <Icon name="calendar" size={17} /> <span>Events</span>
            </NavLink>
            <NavLink to="/admin/people" className={() => clsx("top-nav-item", onPeoplePage && "active")}>
              <Icon name="people" size={17} /> <span>People</span>
            </NavLink>
            {currentTeam && (
              <NavLink to="/admin/settings" className={() => clsx("top-nav-item", onSettingsPage && "active")}>
                <Icon name="settings" size={17} /> <span>Settings</span>
              </NavLink>
            )}
          </nav>
          <span className="topbar-grow" />
          {canSeeBilling && (
            <Link to="/admin/events/new" className="top-new" aria-label="New event">
              <Icon name="plus" size={16} /> <span>New event</span>
            </Link>
          )}
          <HelpMenu />
          {currentTeam &&
            (activeTeams.length > 1 ? (
              <Menu.Root>
                <Menu.Trigger className="team-pill" aria-label={`Team: ${currentTeam.name}. Switch team`}>
                  {teamPill}
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner sideOffset={6} align="end" className="popover-positioner">
                    <Menu.Popup className="menu">
                      {activeTeams.map((t) => (
                        <Menu.Item key={t.id} className="menu-item" onClick={() => setCurrentTeam(t.id)}>
                          <span>{t.name}</span>
                          {t.id === currentTeam.id && <Icon name="check" />}
                        </Menu.Item>
                      ))}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            ) : (
              <span className="team-pill">{teamPill}</span>
            ))}
          <Menu.Root>
            <Menu.Trigger className="avatar-button" aria-label={`Account: ${fullName}`}>
              <Avatar name={fullName || "?"} size={30} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner sideOffset={6} align="end" className="popover-positioner">
                <Menu.Popup className="menu">
                  <div className="menu-head">
                    <strong>{fullName}</strong>
                    <span>{user?.email}</span>
                    {currentTeam && (
                      <span>
                        {currentTeam.name} · {ROLE_LABEL[currentTeam.role]}
                      </span>
                    )}
                  </div>
                  {canSeeBilling && (
                    <Menu.Item className="menu-item" onClick={() => navigate("/admin/billing")}>
                      <span className="menu-item-label">
                        <Icon name="card" /> Billing
                      </span>
                    </Menu.Item>
                  )}
                  <Menu.Item
                    className="menu-item"
                    onClick={async () => {
                      await logout();
                      navigate("/login", { replace: true });
                    }}
                  >
                    <span className="menu-item-label">
                      <Icon name="logout" /> Log out
                    </span>
                  </Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
      </header>
      )}

      <div className={clsx("app-shell", rail && "has-rail", wide && "is-wide")}>
        <main className="app-main">
          <div className="app-column">
            <NewVersionBar />
            {currentTeam && canSeeBilling && !onBillingPage && <BillingBanner teamId={currentTeam.id} isAdmin={currentTeam.role === "approver"} />}
            {children}
          </div>
        </main>
        {rail && <aside className={clsx("app-rail", railLined && "app-rail-lined")}>{rail}</aside>}
      </div>
    </div>
  );
}
