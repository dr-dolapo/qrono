import { router } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { todayKey } from "../calendar/dates";
import { ApiError, api } from "../lib/api";
import { useCachedApi } from "../lib/useCachedApi";
import { colors, font } from "../theme";
import { canPlan, unplanned, useRegularServices, whenText, type NextService, type Team } from "./regularServices";

const PENCIL = require("../../assets/profile-icons/pencil.png") as ImageSourcePropType;
const REPEAT = require("../../assets/profile-icons/refresh.png") as ImageSourcePropType;

/**
 * iPad: New program in the top menu. With regular services it opens a menu under the button
 * (the next unplanned service, the one after it, then a different program), the iPad cousin of
 * the phone's + pop-up. With none, it goes straight to the form. `top` is where the bar ends.
 */
export function NewProgramPopover({ top, right }: { top: number; right: number }) {
  const { data } = useCachedApi<{ teams: Team[] }>("/teams", "teams", () => 30 * 60_000);
  const teams = useMemo(() => (data?.teams ?? []).filter(canPlan), [data]);
  const { upcoming, loading, refresh } = useRegularServices(teams);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<NextService[] | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  if (!teams.length) return null;

  const goToForm = () => router.push({ pathname: "/events/new", params: { day: todayKey() } });
  function show() {
    const next = unplanned(upcoming, 2);
    if (!next.length && !loading) return goToForm();
    setOptions(next.length ? next : null);
    setError(null);
    setOpen(true);
    void refresh();
  }
  const close = () => {
    if (!busy.current) setOpen(false);
  };
  const list = options ?? (loading ? null : unplanned(upcoming, 2));

  async function plan(o: NextService) {
    if (busy.current) return;
    busy.current = true;
    setPlanning(o.key);
    setError(null);
    try {
      let id = upcoming.find((u) => u.key === o.key)?.eventId;
      if (!id) {
        const { event } = await api<{ event: { id: string } }>(`/teams/${encodeURIComponent(o.team.id)}/events`, {
          body: { name: o.name, startAt: o.startAts[0], alsoAt: o.startAts.slice(1), regularServiceId: o.serviceId },
        });
        id = event.id;
      }
      busy.current = false;
      setOpen(false);
      router.push({ pathname: "/events/[id]", params: { id, team: o.team.name } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the program. Please try again.");
    } finally {
      busy.current = false;
      setPlanning(null);
    }
  }

  return (
    <>
      <Pressable
        onPress={open ? close : show}
        style={({ pressed }) => [styles.button, open && styles.buttonOpen, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel="New program"
      >
        <Text style={[styles.plus, open && { color: colors.text }]}>{open ? "×" : "+"}</Text>
        <Text style={[styles.buttonText, open && { color: colors.text }]}>{open ? "Close" : "New program"}</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close} supportedOrientations={["portrait", "landscape", "landscape-left", "landscape-right"]}>
        <Pressable style={styles.dim} onPress={close} accessible={false} importantForAccessibility="no" />
        <View style={[styles.menu, { top: top + 8, right }]} accessibilityViewIsModal onAccessibilityEscape={close}>
          <View style={styles.caret} />
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {list === null ? (
            <View style={[styles.row, { justifyContent: "center" }]} accessible accessibilityLabel="Loading your next service">
              <ActivityIndicator color={colors.muted} />
            </View>
          ) : (
            list.map((o, i) => (
              <Pressable
                key={o.key}
                onPress={() => void plan(o)}
                disabled={planning !== null}
                accessibilityRole="button"
                accessibilityHint="Creates the program"
                style={({ pressed }) => [styles.row, i === 0 && styles.rowFirst, pressed && { opacity: 0.8 }]}
              >
                <Image source={REPEAT} style={[styles.icon, i === 0 && { tintColor: "#dcbcfa" }]} accessible={false} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {o.name}
                  </Text>
                  <Text style={styles.when} numberOfLines={1}>
                    {planning === o.key ? "Creating program…" : `${new Date(`${o.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })} · ${whenText(o)}${teams.length > 1 ? ` · ${o.team.name}` : ""}`}
                  </Text>
                </View>
                {planning === o.key ? <ActivityIndicator color={colors.muted} size="small" /> : i === 0 ? <Text style={styles.tag}>Next</Text> : null}
              </Pressable>
            ))
          )}
          <Pressable
            onPress={() => {
              close();
              goToForm();
            }}
            disabled={planning !== null}
            accessibilityRole="button"
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
          >
            <Image source={PENCIL} style={styles.icon} accessible={false} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name}>Different program</Text>
              <Text style={styles.when}>Any day and time</Text>
            </View>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 16, borderRadius: 10, backgroundColor: "#ffffff" },
  buttonOpen: { backgroundColor: "#2a2b33" },
  plus: { color: "#111", fontSize: 20, lineHeight: 22, marginTop: -2, ...font("600") },
  buttonText: { color: "#111", fontSize: 15, ...font("700") },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.35)" },
  menu: { position: "absolute", width: 380, padding: 8, gap: 4, borderRadius: 20, backgroundColor: "#15161b", borderWidth: 1, borderColor: "#2f3038", boxShadow: "0px 30px 80px rgba(0,0,0,0.65)" },
  caret: { position: "absolute", right: 60, top: -7, width: 14, height: 14, backgroundColor: "#15161b", borderLeftWidth: 1, borderTopWidth: 1, borderColor: "#2f3038", transform: [{ rotate: "45deg" }] },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, minHeight: 56 },
  rowFirst: { backgroundColor: "#1f1530" },
  icon: { width: 20, height: 20, tintColor: "#c9cad1" },
  name: { color: colors.text, fontSize: 15, ...font("700") },
  when: { color: colors.muted, fontSize: 13, ...font("400") },
  tag: { color: "#dcbcfa", backgroundColor: "rgba(179,108,240,0.18)", fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: "hidden", ...font("600") },
  error: { color: colors.danger, fontSize: 13, padding: 8, ...font("400") },
});
