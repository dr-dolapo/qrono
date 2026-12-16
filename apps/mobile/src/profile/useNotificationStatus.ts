import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import { LiveUpdates } from "../../modules/qrono-live-updates/src";

export interface Problem {
  title: string;
  body: string;
  fix: () => void;
}

/**
 * Whether push notifications and Live Updates are on, rechecked when you come back from the phone's settings,
 * and the one problem worth flagging at the top of Profile, if there is one.
 */
export function useNotificationStatus() {
  const [push, setPush] = useState<Notifications.PermissionStatus | "unknown" | null>(null);
  const [live, setLive] = useState<boolean | null>(null);

  const check = useCallback(() => {
    Notifications.getPermissionsAsync()
      .then((p) => setPush(p.status))
      .catch(() => setPush("unknown"));
    setLive(LiveUpdates.available ? LiveUpdates.canPromote() : null);
  }, []);
  useEffect(() => {
    check();
    const sub = AppState.addEventListener("change", (s) => s === "active" && check());
    return () => sub.remove();
  }, [check]);

  const pushOn = push === "granted";
  async function turnOnPush() {
    // The phone only shows its own prompt once; after that it's the Settings app.
    if (push === "undetermined") {
      const p = await Notifications.requestPermissionsAsync().catch(() => null);
      if (p) return setPush(p.status);
    }
    void Linking.openSettings();
  }

  let problem: Problem | null = null;
  if (push !== null && push !== "unknown" && !pushOn)
    problem = {
      title: "Notifications are off",
      body: "Turn them on so approvals, cues and broadcasts reach this phone.",
      fix: () => void turnOnPush(),
    };
  else if (pushOn && live === false)
    problem = {
      title: "Live Updates are off",
      body: "Turn them on to see what's on now from your lock screen during events.",
      fix: () => LiveUpdates.openSettings(),
    };

  return { push, pushOn, live, problem, turnOnPush };
}
