import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { readCache, writeCache } from "../lib/cache";
import { formatTime } from "../lib/time";

export interface Team {
  id: string;
  name: string;
  timezone: string;
  clockFormat: "12h" | "24h";
  role: "approver" | "admin" | "member";
  status: string;
}

/** Admins and Planners can start programs. */
export const canPlan = (t: Pick<Team, "role" | "status">) => t.status === "active" && (t.role === "approver" || t.role === "admin");

interface Occurrence {
  serviceId: string;
  name: string;
  date: string;
  startAts: string[];
  /** The program already planned for this date, if there is one. */
  eventId: string | null;
}
interface Regular {
  organisationType: "church" | "company" | "other" | null;
  upcoming: Occurrence[];
}

/** One coming date of a team's regular service. */
export interface NextService extends Occurrence {
  key: string;
  team: Team;
  /** What this team calls it: a church has services, others have meetings. */
  word: "service" | "meeting";
}

/**
 * The coming dates of the regular services of every team in `teams`, soonest first, planned or
 * not. What's saved on the phone first, then a check each time the screen comes into view.
 */
export function useRegularServices(teams: Team[]) {
  const [saved, setSaved] = useState<Record<string, Regular>>({});
  const [checked, setChecked] = useState<Record<string, true>>({});
  const ids = teams.map((t) => t.id).join(",");
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const call = ++latest.current;
    await Promise.all(
      ids.split(",").filter(Boolean).map(async (id) => {
        try {
          const fresh = await api<Regular>(`/teams/${encodeURIComponent(id)}/regular-services`);
          if (call !== latest.current) return;
          writeCache(`regular:${id}`, fresh);
          setSaved((all) => ({ ...all, [id]: fresh }));
        } catch {
          /* offline: carry on with what's saved */
        }
        if (call === latest.current) setChecked((all) => ({ ...all, [id]: true }));
      }),
    );
  }, [ids]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const upcoming = useMemo(() => {
    const all: NextService[] = [];
    for (const team of teams) {
      const regular = saved[team.id] ?? readCache<Regular>(`regular:${team.id}`)?.value;
      const word = regular?.organisationType === "company" || regular?.organisationType === "other" ? "meeting" : "service";
      for (const o of regular?.upcoming ?? []) all.push({ ...o, key: `${team.id}|${o.serviceId}|${o.date}`, team, word });
    }
    return all.sort((a, b) => (a.startAts[0] ?? "").localeCompare(b.startAts[0] ?? ""));
  }, [teams, saved]);

  /** Nothing to show yet, and the first check is still running. */
  const loading = upcoming.length === 0 && teams.some((t) => !checked[t.id]);
  return { upcoming, loading, refresh };
}

/**
 * The next `count` dates that nobody has planned yet. A time that has already passed today can't
 * be planned, so only what's still to come of that day is offered.
 */
export function unplanned(upcoming: NextService[], count: number, now = Date.now()): NextService[] {
  return upcoming
    .filter((o) => !o.eventId)
    .map((o) => ({ ...o, startAts: o.startAts.filter((s) => Date.parse(s) > now) }))
    .filter((o) => o.startAts.length)
    .slice(0, count);
}

/** "Wednesday, 6:00 PM", or "3 services from 7:00 AM" when a day has several. */
export function whenText(o: NextService): string {
  const first = formatTime(o.startAts[0]!, o.team.timezone);
  if (o.startAts.length > 1) return `${o.startAts.length} ${o.word}s from ${first}`;
  return `${new Date(`${o.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}, ${first}`;
}
