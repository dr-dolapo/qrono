import { Fragment } from "react";

export interface WhoPerson {
  name: string;
  /** No Qrono account: they aren't following the program in the app, so someone may need to nudge them. */
  offApp: boolean;
}

/** "Ada Obi, Funmi [not on Qrono]". */
export function Who({ people }: { people: WhoPerson[] }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={`${p.name}-${i}`}>
          {i > 0 && ", "}
          {p.name}
          {p.offApp && (
            <span className="off-app" title={`${p.name} isn't on Qrono, so they aren't following the program in the app.`}>
              not on Qrono
            </span>
          )}
        </Fragment>
      ))}
    </>
  );
}
