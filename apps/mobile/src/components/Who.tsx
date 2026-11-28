import { Fragment } from "react";
import { StyleSheet, Text } from "react-native";
import type { EventDetail } from "../events/types";
import { font } from "../theme";

export interface WhoPerson {
  name: string;
  /** No Qrono account: not following the program in the app, so someone may need to nudge them. */
  offApp: boolean;
}

/** Who runs an item, as people: "You" for me, and whether each is on Qrono. */
export function whoOf(detail: Pick<EventDetail, "participants">, participantIds: string[], meId?: string | null): WhoPerson[] {
  const byId = new Map(detail.participants.map((p) => [p.id, p]));
  return participantIds.map((id) => {
    if (id === meId) return { name: "You", offApp: false };
    const p = byId.get(id);
    return { name: p?.name ?? "Someone", offApp: p?.kind === "guest" };
  });
}

/** Names inside a <Text>: "Ada Obi, Funmi ◌ not on Qrono". */
export function WhoText({ people }: { people: WhoPerson[] }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={`${p.name}-${i}`}>
          {i > 0 ? ", " : ""}
          {p.name}
          {p.offApp ? <Text style={styles.off}> ◌ not on Qrono</Text> : null}
        </Fragment>
      ))}
    </>
  );
}

/** For screen readers and plain text. */
export const whoLabel = (people: WhoPerson[]) => people.map((p) => (p.offApp ? `${p.name} (not on Qrono)` : p.name)).join(", ");

const styles = StyleSheet.create({
  off: { fontSize: 11, opacity: 0.7, letterSpacing: 0.2, ...font("600") },
});
