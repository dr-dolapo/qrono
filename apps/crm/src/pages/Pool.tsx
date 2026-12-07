import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, api, relative, shortDate, type Person, type Prospect } from "../api";
import { useMe } from "../auth";
import { Alert, Empty, Shell, StagePill } from "../components/ui";

const HEARD: Record<string, string> = {
  field_agent: "A field agent",
  facebook: "Facebook",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  friend_or_church: "A friend or another church",
  event: "An event",
  other: "Somewhere else",
};

/** PRD §12.6: churches nobody is working on, to hand to an agent. */
export function Pool() {
  const { user } = useMe();
  const [list, setList] = useState<Prospect[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ prospects: Prospect[] }>("/pool")
        .then((r) => setList(r.prospects))
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the pool.")),
    [],
  );
  useEffect(() => {
    void load();
    api<{ people: Person[] }>("/people").then((r) => setPeople(r.people.filter((p) => p.status === "active")));
  }, [load]);

  const assign = async (p: Prospect, ownerId: string) => {
    if (!ownerId) return;
    try {
      await api(`/prospects/${p.id}/assign`, { body: { ownerId } });
      toast.success(`${p.name} assigned.`);
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };

  return (
    <Shell title="Unassigned">
      <p className="muted small">
        Churches that signed up on their own{user.role === "city_lead" ? " in your cities" : ""}. Give one to an agent to help during the trial. They're credited only if they claim it within 30 days of sign-up and the claim is approved.
      </p>
      <Alert>{error}</Alert>
      {list === null ? (
        <div className="page-loading" aria-busy="true" />
      ) : list.length === 0 ? (
        <Empty>Nothing unassigned.</Empty>
      ) : (
        <ul className="list">
          {list.map((p) => (
            <li key={p.id} className="row pool-row">
              <Link to={`/prospects/${p.id}`} className="row-main">
                <strong>{p.name}</strong>
                <span className="muted">
                  {[p.city?.name, p.team?.heardAboutUs ? `Heard via ${HEARD[p.team.heardAboutUs] ?? p.team.heardAboutUs}` : null, p.team?.signedUpAt ? `signed up ${shortDate(p.team.signedUpAt)}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                  {p.stage === "trial" && p.team?.trialEndsAt ? ` · trial ends ${relative(p.team.trialEndsAt)}` : ""}
                </span>
              </Link>
              <StagePill stage={p.stage} />
              <select aria-label={`Assign ${p.name}`} value="" onChange={(e) => assign(p, e.target.value)}>
                <option value="">Assign to…</option>
                {people.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.firstName} {o.lastName}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
