import clsx from "clsx";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, STAGES, STAGE_LABEL, api, relative, type Prospect, type Stage } from "../api";
import { useMe } from "../auth";
import { Alert, Empty, Shell, StagePill } from "../components/ui";

export function Prospects() {
  const { user } = useMe();
  const [params, setParams] = useSearchParams();
  const stage = (params.get("stage") ?? "") as Stage | "";
  const owner = params.get("owner") ?? (user.role === "fsa" ? "me" : "all");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [list, setList] = useState<Prospect[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams();
      if (stage) qs.set("stage", stage);
      if (owner === "me") qs.set("owner", "me");
      if (q.trim()) qs.set("q", q.trim());
      api<{ prospects: Prospect[] }>(`/prospects?${qs}`)
        .then((r) => setList(r.prospects))
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load prospects."));
    }, 250);
    return () => window.clearTimeout(t);
  }, [stage, owner, q]);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <Shell
      title="Prospects"
      action={
        <Link to="/prospects/new" className="button button-primary button-small">
          + New lead
        </Link>
      }
    >
      <input className="search" type="search" placeholder="Search by church, contact or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search prospects" />
      <div className="chips" role="group" aria-label="Stage">
        <button type="button" className={clsx("chip", !stage && "chip-on")} onClick={() => set("stage", "")}>
          All
        </button>
        {STAGES.map((s) => (
          <button key={s} type="button" className={clsx("chip", stage === s && "chip-on")} onClick={() => set("stage", s)}>
            {STAGE_LABEL[s]}
          </button>
        ))}
      </div>
      {user.role !== "fsa" && (
        <div className="chips" role="group" aria-label="Whose">
          <button type="button" className={clsx("chip", owner === "me" && "chip-on")} onClick={() => set("owner", "me")}>
            Mine
          </button>
          <button type="button" className={clsx("chip", owner !== "me" && "chip-on")} onClick={() => set("owner", "all")}>
            {user.role === "head_of_sales" ? "Everyone's" : "My team's"}
          </button>
        </div>
      )}
      <Alert>{error}</Alert>
      {list === null ? (
        <div className="page-loading" aria-busy="true" />
      ) : list.length === 0 ? (
        <Empty>{q || stage ? "No prospects match." : "No prospects yet. Log your first church with “New lead”."}</Empty>
      ) : (
        <ul className="list">
          {list.map((p) => (
            <li key={p.id}>
              <Link to={`/prospects/${p.id}`} className="row">
                <span className="row-main">
                  <strong>{p.name}</strong>
                  <span className="muted">
                    {[p.city?.name, p.contact.name, owner !== "me" && p.owner ? p.owner.name : !p.owner ? "Unassigned" : null].filter(Boolean).join(" · ") || "—"}
                    {p.stage === "trial" && p.team?.trialEndsAt ? ` · trial ends ${relative(p.team.trialEndsAt)}` : ""}
                  </span>
                </span>
                <StagePill stage={p.stage} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
