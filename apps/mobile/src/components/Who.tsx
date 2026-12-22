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

/** People who aren't on Qrono yet: a quieter grey than the names around them (with a key line nearby). */
export const OFF_APP_GREY = "#7d8496";

/** Names inside a <Text>: "Ada Obi, Funmi Ade", people who aren't on Qrono in grey. */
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

/** One line under a program that has people who aren't on Qrono, explaining their grey names. */
export function GuestKey({ names }: { names: string[] }) {
  if (!names.length) return null;
  return <Text style={styles.key}>Names in grey aren&apos;t on Qrono yet. They get their part by email, if they have one.</Text>;
}

/** For screen readers and plain text. */
export const whoLabel = (people: WhoPerson[]) => people.map((p) => (p.offApp ? `${p.name} (not on Qrono yet)` : p.name)).join(", ");

const styles = StyleSheet.create({
  guest: { color: OFF_APP_GREY },
  key: { color: "#7d8496", fontSize: 12, lineHeight: 17, marginTop: 12, ...font("400") },
});
