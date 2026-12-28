import { Tip } from "./Tip";
import { Fragment } from "react";

export interface WhoPerson {
  name: string;
  /** No Qrono account: they aren't following the program in the app, so someone may need to nudge them. */
  offApp: boolean;
}

/** "Ada Obi, Funmi Ade": people who aren't on Qrono in grey (and, where there are pictures, without one). */
export function Who({ people }: { people: WhoPerson[] }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={`${p.name}-${i}`}>
          {i > 0 && ", "}
          {p.offApp ? (
            <Tip label={`${p.name} isn't on Qrono yet. They get their part by email, if they have one.`}>
              <span className="off-app-name">{p.name}</span>
            </Tip>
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

/**
 * One line under a program that has people who aren't on Qrono, explaining why their names
 * look different: no picture (where others have one) and grey.
 */
export function GuestKey({ names, pictures = true }: { names: string[]; pictures?: boolean }) {
  if (!names.length) return null;
  return (
    <p className="guest-key">
      {pictures ? "Names without a picture" : "Names in grey"} aren&apos;t on Qrono yet. They get their part by email, if they have one.
    </p>
  );
}
