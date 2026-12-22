import { Menu } from "@base-ui/react/menu";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ApiError, ROLE_LABEL, api, type Member, type PendingInvite, type Role, type TeamSettings } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell } from "../../components/AppShell";
import { Avatar, NoPicture } from "../../components/Avatar";
import { Alert } from "../../components/Form";
import { HelpTip } from "../../components/HelpTip";
import { Icon } from "../../components/Icon";
import { relativeDay } from "../../time";
import { InviteByEmail } from "./InviteByEmail";
import { InviteLink } from "./InviteLink";
import { Skeleton } from "../../components/Skeleton";

interface MembersResponse {
  me: { membershipId: string; role: Role };
  members: Member[];
}

/** Roles are stored as approver / admin / member and shown as Admin / Planner / Member. */
const ROLE_HELP: Record<Role, string> = {
  approver: "Owns the team: approves programs, changes people's roles, and can do everything a Planner can.",
  admin: "Plans events, adds Members, makes invite links and sends programs for approval.",
  member: "Sees the full program of events they're on.",
};

const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * QR001, QR007, QR009: People — everyone on the team and pending email invitations first, then
 * inviting by email, then what the roles mean. People added from an agenda without an account
 * aren't listed here (they're on the events they're part of).
 */
export function TeamPage() {
  const { currentTeam, refresh: refreshAuth } = useAuth();
  const navigate = useNavigate();
  const teamId = currentTeam!.id;
  const [data, setData] = useState<MembersResponse | null>(null);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [settings, setSettings] = useState<TeamSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);

  const canManage = data?.me.role === "approver" || data?.me.role === "admin";

  const load = useCallback(async () => {
    try {
      const members = await api<MembersResponse>(`/teams/${teamId}/members`);
      setData(members);
      if (members.me.role !== "member") {
        const [inv, st] = await Promise.all([
          api<{ invites: PendingInvite[] }>(`/teams/${teamId}/invites`),
          api<{ settings: TeamSettings | null }>(`/teams/${teamId}/settings`),
        ]);
        setSettings(st.settings);
        setInvites(inv.invites);
      } else {
        setInvites([]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load the team.");
    }
  }, [teamId]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  async function act(id: string, action: () => Promise<unknown>, success: string) {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await load();
      toast.success(success);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
      // Only close the confirmation this action belonged to, not one opened meanwhile.
      setConfirmingRemove((current) => (current === id ? null : current));
    }
  }

  if (!data) {
    return (
      <AppShell>
        <h1>People</h1>
        {error ? <Alert>{error}</Alert> : <Skeleton />}
      </AppShell>
    );
  }

  const me = data.me;
  const pending = data.members.filter((m) => m.status === "pending_vetting");
  const active = data.members.filter((m) => m.status === "active");
  const emailInvites = invites.filter((i) => i.channel === "email");

  /** Mirrors the API's rules so people only see choices that will work. */
  // Only Admins change roles, up or down. Planners can remove Members only.
  const roleOptions = (): Role[] => (me.role === "approver" ? ["approver", "admin", "member"] : []);
  const canRemove = (target: Member) => target.id === me.membershipId || me.role === "approver" || (canManage && target.role === "member");

  const rail = canManage && (
    <>
      <InviteLink
        teamId={teamId}
        enabled={settings?.inviteLinkEnabled ?? true}
        needsLettingIn={settings?.linkRequiresApproval ?? true}
        activeLink={invites.find((i) => i.channel === "link") ?? null}
        onTurnOff={(id) => act(id, () => api(`/teams/${teamId}/invites/${id}`, { method: "DELETE" }), "The invite link has been turned off.")}
        onChanged={load}
      />
      {pending.length > 0 && (
        <section className="panel" aria-labelledby="requests-heading">
          <h2 id="requests-heading">Waiting to join</h2>
          <p className="panel-lead">
            {pending.length} {pending.length === 1 ? "request" : "requests"} from the invite link. Check who they are before letting them in.
          </p>
          <ul className="request-list">
            {pending.map((m) => {
              const name = `${m.user.firstName} ${m.user.lastName}`;
              return (
                <li key={m.id}>
                  <div className="request-person">
                    <Avatar name={name} size={28} />
                    <span>
                      <span className="list-name">{name}</span>
                      <span className="list-sub">{m.user.email}</span>
                    </span>
                  </div>
                  <div className="rail-actions rail-actions-row">
                    <button
                      type="button"
                      className="button button-primary button-small"
                      disabled={busyId === m.id}
                      onClick={() => act(m.id, () => api(`/teams/${teamId}/members/${m.id}/approve`, { method: "POST", body: {} }), `${m.user.firstName} has joined the team.`)}
                    >
                      Let in
                    </button>
                    <button
                      type="button"
                      className="button button-secondary button-small"
                      disabled={busyId === m.id}
                      onClick={() => act(m.id, () => api(`/teams/${teamId}/members/${m.id}`, { method: "DELETE" }), `Declined ${m.user.firstName}'s request.`)}
                    >
                      Decline
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );

  return (
    <AppShell rail={rail || undefined}>
      <h1>People</h1>
      <Alert>{error}</Alert>



      <section className="settings-section" aria-labelledby="members-heading">
        <div className="section-head">
          <h2 id="members-heading">Everyone</h2>
          <span className="count">{active.length + emailInvites.length}</span>
          <span className="section-head-grow" />
          <span className="section-head-meta">
            {active.length} joined
            {emailInvites.length > 0 && ` · ${emailInvites.length} invited`}
          </span>
        </div>
        <ul className="list list-ruled">
          {active.map((m) => {
            const isMe = m.id === me.membershipId;
            const options = roleOptions();
            const name = `${m.user.firstName} ${m.user.lastName}`;
            return (
              <li key={m.id} className="list-row">
                <Avatar name={name} size={34} />
                <span className="list-main">
                  <span className="list-name">
                    {name}
                    {isMe && <span className="muted"> (you)</span>}
                  </span>
                  <span className="list-sub">{m.user.email}</span>
                </span>
                <span className="list-meta">
                  <span className="list-status">
                    <Icon name="check" className="tone-good-text" /> Joined
                  </span>
                  <span>{relativeDay(m.joinedAt, viewerZone)}</span>
                </span>
                <span className="list-actions">
                  {options.length > 0 ? (
                    <label>
                      <span className="visually-hidden">Role for {m.user.firstName}</span>
                      <select
                        className="select select-small"
                        value={m.role}
                        disabled={busyId === m.id}
                        title={ROLE_HELP[m.role]}
                        onChange={(e) => {
                          const role = e.target.value as Role;
                          void act(m.id, () => api(`/teams/${teamId}/members/${m.id}`, { method: "PATCH", body: { role } }), `${m.user.firstName} is now ${role === "approver" ? "an" : "a"} ${ROLE_LABEL[role]}.`);
                        }}
                      >
                        {options.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <span className="role-text" title={ROLE_HELP[m.role]}>
                      {ROLE_LABEL[m.role]}
                    </span>
                  )}
                  {canRemove(m) &&
                    (confirmingRemove === m.id ? (
                      <>
                        <button
                          type="button"
                          className="button button-small button-danger"
                          disabled={busyId === m.id}
                          onClick={() =>
                            act(
                              m.id,
                              async () => {
                                await api(`/teams/${teamId}/members/${m.id}`, { method: "DELETE" });
                                if (isMe) {
                                  await refreshAuth();
                                  navigate("/admin", { replace: true });
                                }
                              },
                              `${m.user.firstName} has been removed from the team.`,
                            )
                          }
                        >
                          {isMe ? "Yes, leave" : "Yes, remove"}
                        </button>
                        <button type="button" className="button button-small button-soft" onClick={() => setConfirmingRemove(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <RowMenu label={`Options for ${isMe ? "you" : m.user.firstName}`}>
                        <Menu.Item className="menu-item menu-item-danger" onClick={() => setConfirmingRemove(m.id)}>
                          {isMe ? "Leave team" : "Remove from team"}
                        </Menu.Item>
                      </RowMenu>
                    ))}
                  {!canRemove(m) && canManage && <span className="row-menu-space" aria-hidden="true" />}
                </span>
              </li>
            );
          })}

          {emailInvites.map((i) => (
            <li key={i.id} className="list-row">
              <NoPicture size={34} />
              <span className="list-main">
                <span className="list-name off-app-name">{i.email}</span>
                <span className="list-sub">
                  Invited by {i.invitedBy}
                </span>
              </span>
              <span className="list-meta">
                <span className="list-status">
                  <Icon name="clock" className="tone-warn-text" /> Invited
                </span>
                <span>expires {relativeDay(i.expiresAt, viewerZone)}</span>
              </span>
              <span className="list-actions">
                <span className="role-text">{ROLE_LABEL[i.role]}</span>
                <RowMenu label={`Options for the invitation to ${i.email}`} disabled={busyId === i.id}>
                  <Menu.Item className="menu-item menu-item-danger" onClick={() => act(i.id, () => api(`/teams/${teamId}/invites/${i.id}`, { method: "DELETE" }), `Cancelled the invitation to ${i.email}.`)}>
                    Cancel invitation
                  </Menu.Item>
                </RowMenu>
              </span>
            </li>
          ))}

        </ul>
      </section>

      {canManage && (
        <InviteByEmail
          teamId={teamId}
          myRole={me.role}
          defaultRole={settings?.inviteDefaultRole ?? "member"}
          expiryDays={settings?.inviteExpiryDays ?? 7}
          onInvited={async (email) => {
            toast.success(`Invitation sent to ${email}`);
            await load();
          }}
        />
      )}

      <section className="settings-section" aria-labelledby="roles-heading">
        <div className="section-head">
          <h2 id="roles-heading">Roles</h2>
          <HelpTip label="Roles">
            Only Admins change roles, and a team always keeps at least one Admin. People who join through the invite link start as Members.
          </HelpTip>
        </div>
        <ul className="role-list">
          <li>
            <strong>Admin</strong> {ROLE_HELP.approver}
          </li>
          <li>
            <strong>Planner</strong> {ROLE_HELP.admin}
          </li>
          <li>
            <strong>Member</strong> {ROLE_HELP.member}
          </li>
        </ul>
      </section>
    </AppShell>
  );
}

/** The ⋯ button at the end of a row, with what you can do to that person. */
function RowMenu({ label, disabled, children }: { label: string; disabled?: boolean; children: ReactNode }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="row-menu" aria-label={label} disabled={disabled}>
        <Icon name="dots" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="end" className="popover-positioner">
          <Menu.Popup className="menu">{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
