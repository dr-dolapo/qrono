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
    <Text style={styles.key}>
      {names.map((n, i) => (
        <Text key={`${n}-${i}`}>
          {i === 0 ? "" : i === names.length - 1 ? " and " : ", "}
          <Text style={styles.guest}>{n}</Text>
        </Text>
      ))}
      {names.length === 1 ? " isn't" : " aren't"} on Qrono, so someone may need to nudge them.
    </Text>
  );
}

/** For screen readers and plain text. */
export const whoLabel = (people: WhoPerson[]) => people.map((p) => (p.offApp ? `${p.name} (guest)` : p.name)).join(", ");

const styles = StyleSheet.create({
  guest: { color: GUEST_TEAL },
  key: { color: "#7d8496", fontSize: 12, lineHeight: 17, marginTop: 12, ...font("400") },
});
