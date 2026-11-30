import { Fragment } from "react";

export interface WhoPerson {
  name: string;
  /** No Qrono account: they aren't following the program in the app, so someone may need to nudge them. */
  offApp: boolean;
}

/** "Ada Obi, Funmi Ade": guests from outside the team in teal. */
export function Who({ people }: { people: WhoPerson[] }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={`${p.name}-${i}`}>
          {i > 0 && ", "}
          {p.offApp ? (
            <span className="guest-name" title={`${p.name} is a guest from outside the team. They aren't on Qrono, so someone may need to nudge them.`}>
              {p.name}
            </span>
          ) : (
            p.name
          )}
        </Fragment>
      ))}
    </>
  );
}



/** Guests on the program's items (each once, in program order). */
export function guestNames(detail: { participants: { id: string; name: string; kind: string }[]; tasks: { assigneeIds: string[] }[] }): string[] {
  const guests = new Map(detail.participants.filter((p) => p.kind === "guest").map((p) => [p.id, p.name]));
  const seen = new Set<string>();
  for (const t of detail.tasks) for (const id of t.assigneeIds) if (guests.has(id)) seen.add(guests.get(id)!);
  return [...seen];
}

/** Under a program with guests: "Guest Speaker, Compere and Pastor Moghalu aren't on Qrono…", names in teal. */
export function GuestKey({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <p className="guest-key">
      {names.map((n, i) => (
        <span key={`${n}-${i}`}>
          {i === 0 ? "" : i === names.length - 1 ? " and " : ", "}
          <span className="guest-name">{n}</span>
        </span>
      ))}
      {names.length === 1 ? " isn't" : " aren't"} on Qrono, so someone may need to nudge them.
    </p>
  );
}
