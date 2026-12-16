import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert } from "react-native";
import { ApiError, api } from "../lib/api";

export type Role = "approver" | "admin" | "member";
export const ROLE_LABEL: Record<Role, string> = { approver: "Admin", admin: "Planner", member: "Member" };

interface TeamRow {
  id: string;
  name: string;
  role: Role;
  status: string;
}
interface MySettings {
  me: { reminderEmails: boolean };
  remindersEnabled: boolean;
}
export type MyTeam = TeamRow & Partial<MySettings>;

/** Your teams, with your own settings on each team you're in. Reloads whenever the screen comes back into view. */
export function useMyTeams() {
  const [teams, setTeams] = useState<MyTeam[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void (async () => {
      try {
        const { teams: list } = await api<{ teams: TeamRow[] }>("/teams");
        const rows = await Promise.all(
          list.map(async (t) => (t.status === "active" ? { ...t, ...(await api<MySettings>(`/teams/${t.id}/settings`).catch(() => ({}))) } : t)),
        );
        setTeams(rows);
        setError(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Couldn't load your teams.");
      }
    })();
  }, []);
  useFocusEffect(load);

  async function setReminders(teamId: string, reminderEmails: boolean) {
    const flip = (v: boolean) => setTeams((list) => list?.map((t) => (t.id === teamId ? { ...t, me: { reminderEmails: v } } : t)) ?? null);
    flip(reminderEmails);
    try {
      await api(`/teams/${teamId}/settings/me`, { method: "PATCH", body: { reminderEmails } });
    } catch {
      flip(!reminderEmails);
      Alert.alert("Couldn't save that", "Check your connection and try again.");
    }
  }

  return { teams, error, setReminders };
}

/** "On", "Off" or "Some" across the teams you're in; null when you're in none. */
export function remindersSummary(teams: MyTeam[] | null): string | null {
  const mine = (teams ?? []).filter((t) => t.me);
  if (!mine.length) return null;
  const on = mine.filter((t) => t.me?.reminderEmails).length;
  return on === mine.length ? "On" : on === 0 ? "Off" : "Some";
}
