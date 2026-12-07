import clsx from "clsx";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ApiError, api, shortDate, type Claim } from "../api";
import { useMe } from "../auth";
import { Alert, Empty, Shell, Submit, TextArea, TextField } from "../components/ui";
import { useForm } from "../useForm";

const STATUS: Record<Claim["status"], string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected" };

/** PRD §12.5: claim churches that signed up without your code, and (leaders) decide claims. */
export function Claims() {
  const { user } = useMe();
  const [params] = useSearchParams();
  const [data, setData] = useState<{ mine: Claim[]; toDecide: Claim[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ mine: Claim[]; toDecide: Claim[] }>("/claims")
        .then(setData)
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load claims.")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Shell title="Claims">
      <NewClaim initialEmail={params.get("email") ?? ""} onDone={load} />
      <Alert>{error}</Alert>
      {data && user.role !== "fsa" && (
        <section className="section">
          <h2>Waiting for your decision</h2>
          {data.toDecide.length === 0 ? <Empty>No claims to decide.</Empty> : data.toDecide.map((c) => <Decide key={c.id} claim={c} onDone={load} />)}
        </section>
      )}
      {data && (
        <section className="section">
          <h2>Your claims</h2>
          {data.mine.length === 0 ? (
            <Empty>You haven't claimed any churches.</Empty>
          ) : (
            <ul className="list">
              {data.mine.map((c) => (
                <li key={c.id} className="row">
                  <span className="row-main">
                    <strong>{c.team.name}</strong>
                    <span className="muted">
                      Claimed {shortDate(c.createdAt)}
                      {c.decidedBy ? ` · ${c.status === "approved" ? "approved" : "rejected"} by ${c.decidedBy.name}` : ""}
                      {c.note ? ` · “${c.note}”` : ""}
                    </span>
                  </span>
                  <span className={clsx("pill", c.status === "approved" ? "pill-paid" : c.status === "rejected" ? "pill-cancelled" : "pill-trial")}>{STATUS[c.status]}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Shell>
  );
}

function NewClaim({ initialEmail, onDone }: { initialEmail: string; onDone: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const form = useForm();
  const submit = form.handle(async () => {
    const res = await api<{ claim: Claim }>("/claims", { body: { email } });
    toast.success(res.claim.status === "approved" ? `${res.claim.team.name} is credited to you.` : `Claim sent for ${res.claim.team.name}. Your City Lead will decide.`);
    setEmail("");
    onDone();
  });
  return (
    <form onSubmit={submit} noValidate className="card form">
      <h2 className="card-title">Claim a church</h2>
      <p className="muted small">For a church you brought in that signed up without your code. Enter the exact email they signed up with, within 30 days of signing up.</p>
      <Alert>{form.error}</Alert>
      <TextField label="Their sign-up email" type="email" inputMode="email" value={email} onChange={setEmail} error={form.fields.email} />
      <Submit busy={form.busy}>Claim</Submit>
    </form>
  );
}

function Decide({ claim, onDone }: { claim: Claim; onDone: () => void }) {
  const [note, setNote] = useState("");
  const form = useForm();
  const decide = (action: "approve" | "reject") =>
    form.handle(async () => {
      await api(`/claims/${claim.id}/${action}`, { body: { note: note || undefined } });
      toast.success(action === "approve" ? `${claim.team.name} is credited to ${claim.claimant.name}.` : "Claim rejected.");
      onDone();
    });
  return (
    <div className={clsx("card", claim.ageDays > 7 && "card-warn")}>
      <h3 className="card-title">
        {claim.claimant.name} claims {claim.team.name}
      </h3>
      <p className="small muted">
        Signed up {shortDate(claim.team.signedUpAt)} with {claim.team.email} · claimed {claim.ageDays === 0 ? "today" : `${claim.ageDays} days ago`}
      </p>
      {claim.evidence && claim.evidence.length > 0 ? (
        <div className="small">
          <p>
            <strong>{claim.claimant.name.split(" ")[0]}'s matching leads:</strong>
          </p>
          <ul>
            {claim.evidence.map((e) => (
              <li key={e.prospectId}>
                <Link to={`/prospects/${e.prospectId}`}>{e.name}</Link>: added {shortDate(e.addedAt)}, {e.visitsAndCalls} visits and calls
                {e.firstVisit ? `, first visit ${shortDate(e.firstVisit)}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="small">No matching lead in the CRM. Ask {claim.claimant.name.split(" ")[0]} about their visits before approving.</p>
      )}
      <Alert>{form.error}</Alert>
      <TextArea label="Note (needed to reject)" value={note} onChange={setNote} error={form.fields.note} />
      <div className="button-row">
        <button type="button" className="button button-primary button-small" disabled={form.busy} onClick={decide("approve")}>
          Approve
        </button>
        <button type="button" className="button button-secondary button-small" disabled={form.busy} onClick={decide("reject")}>
          Reject
        </button>
      </div>
    </div>
  );
}
