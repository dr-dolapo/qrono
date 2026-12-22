import { router } from "expo-router";
import { ActivityIndicator, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { dismissKeyboardOnSwipe } from "../lib/keyboard";
import { Group, Row, SubHeader, tone } from "../profile/ui";
import { ROLE_LABEL, useMyTeams } from "../profile/useMyTeams";
import { colors, font, space } from "../theme";

/** Your teams and your role on each, and whether each one sends you reminder emails. */
export default function Teams() {
  return <TeamsView />;
}

/** `embedded`: iPad, in the right-hand pane of Profile, with no back button. */
export function TeamsView({ embedded = false }: { embedded?: boolean }) {
  const { teams, error, setReminders } = useMyTeams();

  return (
    <SafeAreaView style={styles.safe} edges={embedded ? [] : ["top", "left", "right", "bottom"]}>
      <ScrollView {...dismissKeyboardOnSwipe} contentContainerStyle={styles.content}>
        {embedded ? <Text style={{ color: colors.text, fontSize: 22, ...font("700") }} accessibilityRole="header">Teams</Text> : <SubHeader title="Teams" onBack={() => router.back()} />}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!teams && !error ? <ActivityIndicator color={colors.muted} /> : null}
        {teams?.length === 0 ? <Text style={styles.muted}>You're not on a team yet.</Text> : null}
        {teams?.map((t) => (
          <Group key={t.id} title={t.name}>
            <Row
              icon="team"
              label="Your role"
              right={
                <View style={[styles.pill, t.status !== "active" && styles.pillWaiting]}>
                  <Text style={[styles.pillText, t.status !== "active" && { color: tone.warnText }]}>
                    {t.status === "active" ? ROLE_LABEL[t.role] : "Waiting to be let in"}
                  </Text>
                </View>
              }
              last={!t.me}
            />
            {t.me ? (
              <Row
                icon="mail"
                label="Reminder emails"
                sub={t.remindersEnabled ? "Before events you're on, at the times your team has chosen." : "Your team has turned reminders off for now."}
                right={
                  <Switch
                    value={t.me.reminderEmails}
                    onValueChange={(v) => void setReminders(t.id, v)}
                    trackColor={{ true: colors.accent, false: "#3a3b44" }}
                    thumbColor="#ffffff"
                    accessibilityLabel={`Reminder emails for ${t.name}`}
                  />
                }
                last
              />
            ) : null}
          </Group>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  content: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xxl, gap: space.lg },
  muted: { color: tone.value, fontSize: 15, marginHorizontal: space.lg, ...font("400") },
  error: { color: colors.danger, fontSize: 14, ...font("400") },
  pill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: "rgba(185,138,245,0.16)" },
  pillWaiting: { backgroundColor: "rgba(245,165,36,0.14)" },
  pillText: { color: "#d8c2fb", fontSize: 12, ...font("600") },
});
