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

/** Guests from outside the team: their names are a soft teal (with a key line nearby). */
export const GUEST_TEAL = "#7fc9c3";

/** Names inside a <Text>: "Ada Obi, Funmi Ade", guests in teal. */
export function WhoText({ people }: { people: WhoPerson[] }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={`${p.name}-${i}`}>
          {i > 0 ? ", " : ""}
          {p.offApp ? <Text style={styles.guest}>{p.name}</Text> : p.name}
        </Fragment>
      ))}
    </>
  );
}

/** The key for teal names, shown under a program that has guests on it. */
export function GuestKey({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Text style={styles.key}>
      <Text style={styles.guest}>Teal names</Text> are guests from outside the team. They aren't on Qrono, so someone may need to nudge them.
    </Text>
  );
}

/** For screen readers and plain text. */
export const whoLabel = (people: WhoPerson[]) => people.map((p) => (p.offApp ? `${p.name} (guest)` : p.name)).join(", ");

const styles = StyleSheet.create({
  guest: { color: GUEST_TEAL },
  key: { color: "#7d8496", fontSize: 12, lineHeight: 17, marginTop: 12, ...font("400") },
});
