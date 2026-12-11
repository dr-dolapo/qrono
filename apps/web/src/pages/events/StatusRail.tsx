import clsx from "clsx";
import { openLiveScreenWindow } from "../../liveScreenWindow";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, STATUS_LABEL, api, type EventDetail, type Member, type SettingsResponse } from "../../api";
import { refreshComingUp } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { HelpTip } from "../../components/HelpTip";
import { Icon } from "../../components/Icon";
import type { Mutate } from "./EventEditor";
import { Checkbox } from "../../components/Checkbox";
import { SwapText } from "../../components/SwapText";

const STEPS = [
  { status: "draft", label: "Draft" },
  { status: "review", label: "In review" },
  { status: "approved", label: "Approved, everyone emailed" },
  { status: "live", label: "Live" },
] as const;
/** When the team doesn't require approval there's no review step. */
const STEPS_NO_REVIEW = [
  { status: "draft", label: "Draft" },
  { status: "approved", label: "Published, everyone emailed" },
  { status: "live", label: "Live" },
] as const;

const names = (list: { name: string }[]) => list.map((a) => a.name).join(", ");

/**
 * The right rail of an event: where the program is in its lifecycle (PRD §7),
 * and the one next step.
 */
export function StatusRail({ detail, mutate, onApproved }: { detail: EventDetail; mutate: Mutate; onApproved?: (name: string, at: string) => void }) {
  const { event, permissions, approvers, tasks, me, team } = detail;
  const [choosing, setChoosing] = useState(false);
  const [teamApprovers, setTeamApprovers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Who can approve is fetched as soon as the draft has something on it (it will need approving),
  // so "Send for review" opens with the list straight away. It's checked again when it opens.
  const approverChoices = useApproverChoices(event.teamId, permissions.canSubmit, choosing);
  useEffect(() => {
    if (!choosing || !approverChoices) return;
    // Teams can stop people approving what they sent; then they aren't offered.
    const list = approverChoices.members.filter((m) => m.status === "active" && m.role === "approver" && (team.allowSelfApproval || m.user.id !== me.userId));
    setTeamApprovers(list);
    setSelected((current) => {
      const kept = current.filter((id) => list.some((m) => m.user.id === id));
      if (kept.length) return kept;
      const defaults = approverChoices.defaultApproverIds.filter((id) => list.some((m) => m.user.id === id));
      return defaults.length ? defaults : list.length === 1 ? [list[0]!.user.id] : [];
    });
  }, [choosing, approverChoices, team.allowSelfApproval, me.userId]);
  useEffect(() => {
    if (choosing && approverChoices === null) setError("Couldn't load the team's Admins.");
  }, [choosing, approverChoices]);

  async function run(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await mutate(path, "POST", body);
      setChoosing(false);
      if (path === "/approve") {
        const mine = res.approvers.find((a) => a.userId === me.userId);
        onApproved?.(mine?.name ?? "You", mine?.approvedAt ?? new Date().toISOString());
      }
      refreshComingUp();
      const done: Record<string, string> = {
        "/submit": "Sent for review",
        "/approve": "Approved. Everyone is being emailed their part.",
        "/withdraw": "Taken back to draft",
        "/publish": "Published. Everyone is being emailed their part.",
      };
      // Approving gets the stamp instead of a toast.
      if (done[path] && path !== "/approve") toast.success(done[path]);
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fields)[0] ?? err.message) : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const approvedBy = approvers.filter((a) => a.approvedAt);
  const steps = team.requireApproval || event.status === "review" ? STEPS : STEPS_NO_REVIEW;
  const stepIndex = steps.findIndex((s) => s.status === event.status);

  const explanation: Record<string, string> = {
    draft: team.requireApproval
      ? "Only Planners and Admins can see it. Send it to an Admin when it's ready."
      : "Only Planners and Admins can see it. Publish it when it's ready; your team doesn't need approval.",
    review: `Waiting for ${names(approvers) || "an Admin"}. The plan is locked while it's in review.`,
    approved: `${approvedBy.length ? `Approved by ${names(approvedBy)}. ` : ""}Everyone on the program has been emailed their part.`,
    live: "The event is running. Changes to what hasn't happened yet are emailed 2 minutes after your last edit.",
    past: "This event is over.",
  };

  let primary: React.ReactNode = null;
  let helper: string | null = null;
  if (event.status === "draft" && permissions.canManage) {
    helper =
      tasks.length === 0
        ? "Add at least one item to the agenda first."
        : null;
    primary = team.requireApproval ? (
      !choosing && (
        <button type="button" className="button button-primary button-pill" disabled={!permissions.canSubmit} onClick={() => setChoosing(true)}>
          Send for review
        </button>
      )
    ) : (
      <button type="button" className="button button-primary button-pill" disabled={!permissions.canPublish || busy} onClick={() => run("/publish")}>
        <SwapText text={busy ? "Publishing…" : "Publish program"} />
      </button>
    );
  } else if (event.status === "review") {
    primary = (
      <>
        {permissions.canApprove && (
          <button type="button" className="button button-primary button-pill" disabled={busy} onClick={() => run("/approve")}>
            <SwapText text={busy ? "Approving…" : "Approve program"} />
          </button>
        )}
        {!team.allowSelfApproval && team.submittedBy === me.userId && approvers.some((a) => a.userId === me.userId) && (
          <p className="rail-helper">You sent this for review, so another Admin needs to approve it.</p>
        )}
        {permissions.canWithdraw && (
          <button type="button" className="button button-secondary button-pill" disabled={busy} onClick={() => run("/withdraw")}>
            Move back to draft
          </button>
        )}
      </>
    );
  } else if ((event.status === "approved" || event.status === "live") && permissions.canRunLive) {
    primary = (
      <Link
        className="button button-primary button-pill"
        to={`/command/${event.id}`}
        target="_blank"
        rel="noopener"
        onClick={(e) => openLiveScreenWindow(e, event.id)}
      >
        <Icon name="play" size={14} /> Open command centre
      </Link>
    );
  }

  return (
    <>
      <section aria-labelledby="status-heading">
        <div className="rail-label">
          <h2 id="status-heading">Program status</h2>
          <HelpTip label="Program status">
            Draft → In review → Approved → Live. Nobody is emailed until an Admin approves the program; then everyone gets their part, and anyone new
            is invited to the team.
          </HelpTip>
        </div>
        <p className="rail-big">{STATUS_LABEL[event.status]}</p>
        <p className="rail-text">{explanation[event.status]}</p>
        {event.status !== "past" && (
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={s.status} className={clsx(i === stepIndex && "on", i < stepIndex && "done")} aria-current={i === stepIndex ? "step" : undefined}>
                <span className="step-dot">{i < stepIndex ? <Icon name="check" size={11} /> : i + 1}</span>
                {s.label}
              </li>
            ))}
          </ol>
        )}
        <Alert>{error}</Alert>

        {choosing && (
          <fieldset className="approver-choice">
            <legend className="approver-legend">Who should approve it?</legend>
            <div className="approver-body">
            {teamApprovers.length === 0 && !error && <p className="small muted">Loading the team's Admins…</p>}
            {teamApprovers.map((m) => {
              const on = selected.includes(m.user.id);
              return (
                <label key={m.id} className="check-row">
                  <Checkbox checked={on} onChange={() => setSelected((s) => (on ? s.filter((x) => x !== m.user.id) : [...s, m.user.id]))} />
                  {m.user.firstName} {m.user.lastName}
                  {m.user.id === me.userId && <span className="muted"> (you)</span>}
                </label>
              );
            })}
            <p className="small muted">Any one of them can approve.</p>
            <div className="rail-actions">
              <button type="button" className="button button-primary button-pill" disabled={busy || selected.length === 0} onClick={() => run("/submit", { approverIds: selected })}>
                <SwapText text={busy ? "Sending…" : "Send for review"} />
              </button>
              <button type="button" className="button button-soft" onClick={() => setChoosing(false)}>
                Cancel
              </button>
            </div>
            </div>
          </fieldset>
        )}
        {primary && <div className="rail-actions">{primary}</div>}
        {helper && <p className="rail-helper">{helper}</p>}
      </section>

    </>
  );
}

type ApproverChoices = { members: Member[]; defaultApproverIds: string[] };
const choicesCache = new Map<string, { at: number; data: ApproverChoices }>();
const choicesInFlight = new Map<string, Promise<ApproverChoices>>();
const FRESH_MS = 5 * 60_000;

function fetchChoices(teamId: string): Promise<ApproverChoices> {
  let p = choicesInFlight.get(teamId);
  if (!p) {
    p = Promise.all([api<{ members: Member[] }>(`/teams/${teamId}/members`), api<SettingsResponse>(`/teams/${teamId}/settings`)])
      .then(([r, settings]) => {
        const data = { members: r.members, defaultApproverIds: settings.settings?.defaultApproverIds ?? [] };
        choicesCache.set(teamId, { at: Date.now(), data });
        return data;
      })
      .finally(() => choicesInFlight.delete(teamId));
    choicesInFlight.set(teamId, p);
  }
  return p;
}

/**
 * The team's members and default approvers, kept for the session.
 * - `prefetch`: fetch now if there's nothing recent (the draft has items, so it'll need approving).
 * - `revalidate`: the picker just opened: show what we have and check it once more in the background.
 * undefined: not loaded yet; null: couldn't load.
 */
function useApproverChoices(teamId: string, prefetch: boolean, revalidate: boolean): ApproverChoices | null | undefined {
  const [data, setData] = useState<ApproverChoices | null | undefined>(() => choicesCache.get(teamId)?.data);
  useEffect(() => {
    if (!prefetch && !revalidate) return;
    const cached = choicesCache.get(teamId);
    if (cached) setData(cached.data);
    if (!revalidate && cached && Date.now() - cached.at < FRESH_MS) return;
    let alive = true;
    fetchChoices(teamId)
      .then((d) => alive && setData(d))
      .catch(() => alive && !cached && setData(null));
    return () => {
      alive = false;
    };
  }, [teamId, prefetch, revalidate]);
  return data;
}
