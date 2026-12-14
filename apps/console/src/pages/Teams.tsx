import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { ACTION_LABEL, ApiError, MEMBER_ROLE, api, when, type TeamDetail, type TeamSummary } from "../api";
import { useAuth } from "../auth";
import { ActionDialog, Alert, Loading, Pill, Shell, StatusPill, can, day, naira, relative } from "../components";
import { useLoad, useToast } from "../load";

export function Teams() {
  const { data, error } = useLoad<{ teams: TeamSummary[] }>("/teams");
  return (
    <Shell crumbs="Teams">
      <h1>Teams</h1>
      <p className="muted lede">The newest 100 teams. Use search to find any other.</p>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th>Team</th><th>City</th><th>Plan</th><th>Standing</th><th>People</th><th>Signed up</th></tr>
            </thead>
            <tbody>
              {data.teams.map((t) => (
                <tr key={t.id}>
                  <td><Link to={`/teams/${t.id}`}>{t.name}</Link></td>
                  <td>{t.city ?? "—"}</td>
                  <td>{t.plan ?? "—"}</td>
                  <td><StatusPill status={t.status} /></td>
                  <td>{t.members}</td>
                  <td className="nowrap">{day(t.createdAt)}</td>
                </tr>
              ))}
              {data.teams.length === 0 && <tr><td colSpan={6} className="muted">No teams yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}

type Dialog = null | "extend" | "free" | "access" | { invite: TeamDetail["invites"][number] };

const HEARD: Record<string, string> = { field_agent: "a field agent", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", friend_or_church: "a friend or church", event: "an event", other: "somewhere else" };

/** When the trial or paid period ends (or ended, for a read-only team). */
function endsAt(b: TeamDetail["billing"]): string | null {
  if (!b) return null;
  return b.until ?? (b.firstPaidAt ? b.periodEnd : b.trialEndsAt);
}

export function Team() {
  const { id } = useParams();
  const { me } = useAuth();
  const roles = me!.staff!.roles;
  const { data, error, reload } = useLoad<TeamDetail>(`/teams/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useToast();
  const done = (message: string) => () => {
    setDialog(null);
    setToast(message);
    void reload();
  };
  const name = data?.team.name ?? "Team";
  return (
    <Shell crumbs={`Teams / ${name}`}>
      <Alert>{error}</Alert>
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="head">
            <div className="head-main">
              <div className="head-title">
                <h1>{data.team.name}</h1>
                <StatusPill status={data.billing?.status ?? null} />
                {data.team.type && <Pill>{data.team.type[0]!.toUpperCase() + data.team.type.slice(1)}</Pill>}
                {data.team.enterprise && <Pill tone="staff">Enterprise</Pill>}
              </div>
              <div className="muted small">
                {[...new Set([data.team.city, data.team.state].filter(Boolean))].join(", ") || "No city"} · signed up {day(data.team.createdAt)}
                {data.team.heardAbout && <> · heard about Qrono from {HEARD[data.team.heardAbout] ?? data.team.heardAbout}</>} · team ID <span className="mono">{data.team.id}</span>
              </div>
            </div>
            <div className="row">
              {can(roles, "support") &&
                (data.supportAccess.mine ? (
                  <Link className="button" to={`/teams/${data.team.id}/customer`}>
                    View as customer
                  </Link>
                ) : (
                  <button type="button" className="button" onClick={() => setDialog("access")}>
                    Support access…
                  </button>
                ))}
              {can(roles, "billing") && data.billing && <TeamActions onPick={setDialog} trial={!data.billing.firstPaidAt} />}
            </div>
          </div>

          <div className="stats">
            <div className="card stat">
              <div className="stat-k">Plan</div>
              <div className="stat-v">{data.billing?.plan.name ?? "—"}</div>
              <div className="k">{data.billing ? planLine(data.billing) : ""}</div>
            </div>
            <div className="card stat">
              <div className="stat-k">{data.billing?.status === "trialing" ? "Trial ends" : data.billing?.status === "read_only" ? "Read-only since" : "Renews"}</div>
              <div className="stat-v">{day(endsAt(data.billing))}</div>
              <div className="k">{relative(endsAt(data.billing))}</div>
            </div>
            <div className="card stat">
              <div className="stat-k">People</div>
              <div className="stat-v">
                {data.peopleUsed} of {data.billing?.plan.userLimit ?? "—"}
              </div>
              <div className="bar">
                <div style={{ width: `${Math.min(100, (100 * data.peopleUsed) / (data.billing?.plan.userLimit || 1))}%` }} />
              </div>
            </div>
            <div className="card stat">
              <div className="stat-k">Events</div>
              <div className="stat-v">{Object.values(data.eventCounts).reduce((a, b) => a + b, 0)}</div>
              <div className="k">
                {Object.entries(data.eventCounts)
                  .map(([s, n]) => `${n} ${s.replace("_", " ")}`)
                  .join(" · ") || "None yet"}
              </div>
            </div>
          </div>

          <div className="split">
            <div className="stack">
              <section className="card">
                <h2>People</h2>
                <table className="table">
                  <thead>
                    <tr><th>Name</th><th>Role</th><th>Status</th><th>Last seen</th></tr>
                  </thead>
                  <tbody>
                    {data.members.map((m) => (
                      <tr key={m.id}>
                        <td><Link to={`/users/${m.id}`}>{m.name || m.email}</Link></td>
                        <td>{MEMBER_ROLE[m.role] ?? m.role}</td>
                        <td>{m.status === "active" ? <Pill tone="ok">Active</Pill> : <Pill tone="warn">Waiting to be let in</Pill>}</td>
                        <td className="nowrap">{m.lastSeenAt ? relative(m.lastSeenAt) : "—"}</td>
                      </tr>
                    ))}
                    {data.invites.map((i) => (
                      <tr key={i.id}>
                        <td><b>{i.email}</b></td>
                        <td>{MEMBER_ROLE[i.role] ?? i.role}</td>
                        <td><Pill tone="warn">Invited</Pill></td>
                        <td className="nowrap">
                          {can(roles, "support") ? (
                            <button type="button" className="link small" onClick={() => setDialog({ invite: i })}>
                              Resend invite
                            </button>
                          ) : (
                            `expires ${relative(i.expiresAt)}`
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="card">
                <h2>Payments</h2>
                {data.payments.length === 0 ? (
                  <p className="empty">No payments yet.</p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr><th>Date</th><th>Amount</th><th>What</th><th>Reference</th><th /></tr>
                    </thead>
                    <tbody>
                      {data.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="nowrap">{day(p.paidAt)}</td>
                          <td><b>{naira(p.amountKobo)}</b></td>
                          <td>{[p.kind === "new" ? "First payment" : p.kind === "upgrade" ? "Upgrade" : "Renewal", `${p.plan} ${p.cycle}`].join(" · ")}</td>
                          <td className="mono">{p.reference ?? "—"}</td>
                          <td>{p.refundedAt ? <Pill tone="bad">Refunded</Pill> : <Pill tone="ok">Paid</Pill>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <section className="card">
                <h2>Recent events</h2>
                {data.events.length === 0 ? (
                  <p className="empty">No events yet.</p>
                ) : (
                  <table className="table">
                    <tbody>
                      {data.events.map((e) => (
                        <tr key={e.id}>
                          <td><b>{e.name}</b></td>
                          <td className="nowrap">{when(e.startAt)}</td>
                          <td><Pill tone={e.status === "live" ? "staff" : "plain"}>{e.status.replace("_", " ")}</Pill></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
            <div className="stack">
              <section className="card">
                <h2>Account</h2>
                <div className="facts">
                  <div><div className="k">Payer</div><div className="v">{data.billing?.payerEmail ?? "—"}</div></div>
                  <div><div className="k">First paid</div><div className="v">{day(data.billing?.firstPaidAt)}</div></div>
                  <div><div className="k">Sales agent</div><div className="v">{data.salesAgent ? `${data.salesAgent.name} · ${data.salesAgent.agentCode}` : "None"}</div></div>
                  <div><div className="k">City Lead</div><div className="v">{data.salesAgent?.cityLead ?? "—"}</div></div>
                  <div><div className="k">Renews by</div><div className="v">{methodLabel(data.billing?.paymentMethod)}</div></div>
                  <div><div className="k">Billing emails</div><div className="v">{data.billingEmails.length ? `${data.billingEmails.length} sent, last ${relative(data.billingEmails[0]!.sentAt)}` : "None sent"}</div></div>
                  {data.billing?.cancelAtPeriodEnd && <div><div className="k">Renewal</div><div className="v">Cancelled, ends at period end</div></div>}
                  {data.billing?.pendingPlanId && <div><div className="k">Switching to</div><div className="v">{data.billing.pendingPlanId} at renewal</div></div>}
                </div>
              </section>
              <AccessCard
                access={data.supportAccess}
                canOpen={can(roles, "support")}
                canEndOthers={roles.includes("owner")}
                teamId={data.team.id}
                onOpen={() => setDialog("access")}
                onEnded={done("Support access ended")}
              />
              <section className="card">
                <h2>History for this team</h2>
                {data.history.length === 0 ? (
                  <p className="empty">Nothing yet.</p>
                ) : (
                  <div className="history">
                    {data.history.map((h, i) => (
                      <div key={i}>
                        <span className="when">{when(h.at)}</span>
                        <span>
                          {h.staff ?? "Someone"}: {(ACTION_LABEL[h.action] ?? h.action).toLowerCase()}
                          {h.reason && <> · “{h.reason}”</>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>

          {dialog === "extend" && data.billing && (
            <ExtendDialog trial={!data.billing.firstPaidAt} teamId={data.team.id} onClose={() => setDialog(null)} onDone={done(data.billing.firstPaidAt ? "Paid period extended" : "Trial extended")} />
          )}
          {dialog === "access" && <AccessDialog teamId={data.team.id} teamName={data.team.name} onClose={() => setDialog(null)} onDone={done("Support access open")} />}
          {dialog === "free" && <FreePlanDialog teamId={data.team.id} onClose={() => setDialog(null)} onDone={done("Free plan given")} />}
          {dialog && typeof dialog === "object" && (
            <ActionDialog
              title={`Resend the invite to ${dialog.invite.email}?`}
              intro="They get a new email with a fresh link. The old link stops working."
              confirm="Resend invite"
              run={(reason) => api(`/teams/${data.team.id}/invites/${dialog.invite.id}/resend`, { body: { reason } })}
              onClose={() => setDialog(null)}
              onDone={done("Invite resent")}
            />
          )}
        </>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Shell>
  );
}

function planLine(b: NonNullable<TeamDetail["billing"]>): string {
  if (b.status === "trialing") return "7-day trial";
  return `${b.cycle === "annual" ? "Yearly" : "Monthly"}${b.firstPaidAt ? "" : " · given free"}`;
}

function methodLabel(m: string | null | undefined): string {
  if (m === "card_auto") return "Card, automatically";
  if (m === "pay_link") return "Emailed payment link";
  if (m === "invoice") return "Invoice";
  return "—";
}

function TeamActions({ onPick, trial }: { onPick: (d: Dialog) => void; trial: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const pick = (d: Dialog) => {
    setOpen(false);
    onPick(d);
  };
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="button primary" aria-expanded={open} onClick={() => setOpen(!open)}>
        Actions ▾
      </button>
      {open && (
        <div className="menu-list" role="menu">
          <button type="button" role="menuitem" onClick={() => pick("extend")}>
            {trial ? "Extend trial…" : "Extend paid period…"}
          </button>
          <button type="button" role="menuitem" onClick={() => pick("free")}>
            Give a plan free for a while…
          </button>
        </div>
      )}
    </div>
  );
}

function ExtendDialog({ trial, teamId, onClose, onDone }: { trial: boolean; teamId: string; onClose: () => void; onDone: () => void }) {
  const [days, setDays] = useState(7);
  return (
    <ActionDialog
      title={trial ? "Extend the trial" : "Extend the paid period"}
      intro={trial ? "They keep Standard limits for longer. Counted from today if the trial has already ended." : "Their plan carries on for longer before the next payment is due."}
      confirm={`Add ${days} ${days === 1 ? "day" : "days"}`}
      run={(reason) => api(`/teams/${teamId}/extend`, { body: { days, reason } })}
      onClose={onClose}
      onDone={onDone}
    >
      <label>
        Days to add
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[3, 7, 14, 30].map((d) => (
            <option key={d} value={d}>{d} days</option>
          ))}
        </select>
      </label>
    </ActionDialog>
  );
}

function FreePlanDialog({ teamId, onClose, onDone }: { teamId: string; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<"starter" | "standard">("standard");
  const [days, setDays] = useState(30);
  return (
    <ActionDialog
      title="Give a plan free for a while"
      intro="Starts today. When it ends they renew by emailed payment link, like any team."
      confirm="Give plan"
      run={(reason) => api(`/teams/${teamId}/free-plan`, { body: { plan, days, reason } })}
      onClose={onClose}
      onDone={onDone}
    >
      <label>
        Plan
        <select value={plan} onChange={(e) => setPlan(e.target.value as "starter" | "standard")}>
          <option value="starter">Starter</option>
          <option value="standard">Standard</option>
        </select>
      </label>
      <label>
        For
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[30, 60, 90, 180, 365].map((d) => (
            <option key={d} value={d}>{d} days</option>
          ))}
        </select>
      </label>
    </ActionDialog>
  );
}

/** Seeing inside the team: closed unless this staff member has support access open (PRD §13.4). */
function AccessCard({
  access,
  canOpen,
  canEndOthers,
  teamId,
  onOpen,
  onEnded,
}: {
  access: TeamDetail["supportAccess"];
  canOpen: boolean;
  canEndOthers: boolean;
  teamId: string;
  onOpen: () => void;
  onEnded: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  async function end(id: string) {
    try {
      await api(`/support-access/${id}/end`, { method: "POST" });
      onEnded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't end it. Try again.");
    }
  }
  const others = access.open.filter((a) => a.id !== access.mine?.id);
  return (
    <section className="card closed">
      <h2>{access.mine ? `You can see inside until ${when(access.mine.endsAt)}` : "Inside this team is closed"}</h2>
      {access.mine ? (
        <p className="small">Read only. Why: “{access.mine.reason}”. The team's Admins have been told.</p>
      ) : (
        <p className="small">Programs, comments and broadcasts need support access: a reason, up to 24 hours, and the team's Admins are told.</p>
      )}
      {others.map((a) => (
        <p key={a.id} className="small muted">
          {a.staff} has access until {when(a.endsAt)} · “{a.reason}”{" "}
          {canEndOthers && (
            <button type="button" className="link" onClick={() => void end(a.id)}>
              End it
            </button>
          )}
        </p>
      ))}
      <Alert>{error}</Alert>
      <div className="row">
        {access.mine ? (
          <>
            <Link className="button" to={`/teams/${teamId}/customer`}>
              View as customer
            </Link>
            <button type="button" className="button" onClick={() => void end(access.mine!.id)}>
              End support access
            </button>
          </>
        ) : (
          canOpen && (
            <button type="button" className="button" onClick={onOpen}>
              Open support access…
            </button>
          )
        )}
      </div>
    </section>
  );
}

function AccessDialog({ teamId, teamName, onClose, onDone }: { teamId: string; teamName: string; onClose: () => void; onDone: () => void }) {
  const [hours, setHours] = useState(2);
  return (
    <ActionDialog
      title={`Open support access to ${teamName}?`}
      intro="You'll see their programs, comments and broadcasts, read only. Their Admins get a note in their Inbox and an email saying who looked, for how long and why."
      confirm={`Open for ${hours} ${hours === 1 ? "hour" : "hours"}`}
      run={(reason) => api(`/teams/${teamId}/support-access`, { body: { hours, reason } })}
      onClose={onClose}
      onDone={onDone}
    >
      <label>
        For how long
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          {[1, 2, 4, 8, 24].map((h) => (
            <option key={h} value={h}>
              {h} {h === 1 ? "hour" : "hours"}
            </option>
          ))}
        </select>
      </label>
    </ActionDialog>
  );
}
