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

/** The key for teal names, under a program that has guests on it. */
export function GuestKey({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="guest-key">
      <span className="guest-name">Teal names</span> are guests from outside the team. They aren't on Qrono, so someone may need to nudge them.
    </p>
  );
}
