import { router } from "expo-router";
import * as Updates from "expo-updates";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, Alert, Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LiveUpdates } from "../../../modules/qrono-live-updates/src";
import { useAuth } from "../../auth/AuthProvider";
import { useLayout } from "../../lib/layout";
import { TeamsView } from "../teams";
import { BlockedView } from "../blocked";
import { Button } from "../../components/Button";
import { ApiError, BUILD, RELEASE, api } from "../../lib/api";
import { dismissKeyboardOnSwipe } from "../../lib/keyboard";
import { Group, LineIcon, Row, Value, styles as ui, tone } from "../../profile/ui";
import { useNotificationStatus, type Problem } from "../../profile/useNotificationStatus";
import { remindersSummary, useMyTeams } from "../../profile/useMyTeams";
import { colors, font, radius, space } from "../../theme";

/** The public site: Terms and Privacy Policy. */
const SITE = "https://qrono.co.uk";

/**
 * You: name, what's switched off that could make you miss a cue, your notifications, teams and help.
 * Grouped lists with grey line icons; teams and blocked people are one tap in.
 */
export default function Profile() {
  const { user, logOut } = useAuth();
  const { teams, error } = useMyTeams();
  const status = useNotificationStatus();
  const [checking, setChecking] = useState(false);
  // iPad: like Settings, the list on the left and the chosen row's screen on the right.
  const { wide } = useLayout();
  const [pane, setPane] = useState<"notifications" | "teams" | "blocked">("notifications");
  const go = (to: "teams" | "blocked") => (wide ? setPane(to) : router.push(`/${to}`));

  if (!user) return null;
  const initials = `${user.firstName[0] ?? ""}${user.lastName[0] ?? ""}`.toUpperCase();
  const reminders = remindersSummary(teams);
  const platform = Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android";
  // What support needs to know: the release (the same number on iPhone, Android and web), then
  // the store build and which over-the-air update is running.
  const detail = [`${platform} build ${BUILD ?? "—"}`, Updates.updateId ? `update ${Updates.updateId.slice(0, 8)}` : "no updates yet"].join(" · ");

  function confirmLogOut() {
    Alert.alert("Log out of Qrono?", "You'll stop getting notifications on this phone until you log in again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Log out", style: "destructive", onPress: () => void logOut() },
    ]);
  }

  async function checkForUpdate() {
    if (!Updates.isEnabled || __DEV__) return Alert.alert("Updates", "Updates aren't available in this build.");
    setChecking(true);
    try {
      const { isAvailable } = await Updates.checkForUpdateAsync();
      if (!isAvailable) return Alert.alert("You're up to date", "This is the latest version of Qrono.");
      await Updates.fetchUpdateAsync();
      Alert.alert("Update ready", "Restart Qrono to use the new version.", [
        { text: "Later", style: "cancel" },
        { text: "Restart", onPress: () => void Updates.reloadAsync() },
      ]);
    } catch {
      Alert.alert("Couldn't check for updates", "Check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }

  function contactSupport() {
    void Linking.openURL(
      `mailto:support@qrono.co.uk?subject=${encodeURIComponent(`Help with Qrono ${RELEASE} (${platform})`)}&body=${encodeURIComponent(`\n\n—\nQrono ${RELEASE}, ${detail}`)}`,
    );
  }

  const onOff = (on: boolean | null) => (on === null ? undefined : <Value text={on ? "On" : "Off"} warn={!on} />);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={wide ? styles.wideRow : { flex: 1 }}>
      <ScrollView {...dismissKeyboardOnSwipe} style={wide ? styles.wideList : undefined} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={ui.title} accessibilityRole="header">
          Profile
        </Text>

        <View style={{ gap: space.sm }}>
          <View style={ui.group}>
            <View style={styles.identity}>
              <View style={styles.avatar} accessibilityElementsHidden>
                <Text style={styles.avatarText}>{initials}</Text>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {user.firstName} {user.lastName}
                </Text>
                <Text style={styles.email} numberOfLines={1}>
                  {user.email}
                </Text>
              </View>
            </View>
            <NameEditor />
          </View>
          <Text style={styles.hint}>To change your email or password, use Qrono on the web.</Text>
        </View>

        {status.problem ? <ProblemCard problem={status.problem} /> : null}

        <Group title="Notifications">
          <Row
            icon="bell"
            label="Push notifications"
            right={status.push === null ? undefined : onOff(status.pushOn)}
            onPress={() => void status.turnOnPush()}
            accessibilityLabel={`Push notifications, ${status.pushOn ? "on" : "off"}. Opens settings.`}
            last={status.live === null && !reminders}
          />
          {status.live !== null ? (
            <Row
              icon="bolt"
              label="Live Updates"
              right={onOff(status.live)}
              onPress={() => LiveUpdates.openSettings()}
              accessibilityLabel={`Live Updates, ${status.live ? "on" : "off"}. Opens settings.`}
              last={!reminders}
            />
          ) : null}
          {reminders ? (
            <Row icon="mail" label="Reminder emails" right={<Value text={reminders} />} onPress={() => go("teams")} last />
          ) : null}
        </Group>

        <Group title="Account">
          <Row
            icon="team"
            label="Teams"
            right={teams ? <Value text={String(teams.length)} /> : error ? undefined : <ActivityIndicator color={colors.muted} size="small" />}
            onPress={() => go("teams")}
          />
          <Row icon="shield" label="Blocked people" onPress={() => go("blocked")} last />
        </Group>

        <Group title="Help">
          <Row icon="help" label="Contact support" onPress={contactSupport} chevron={false} />
          <Row
            icon="refresh"
            label="Check for updates"
            right={checking ? <ActivityIndicator color={colors.muted} size="small" /> : undefined}
            onPress={checking ? undefined : checkForUpdate}
            chevron={false}
            last
          />
        </Group>

        <Group>
          <Row icon="logout" label="Log out" onPress={confirmLogOut} chevron={false} last />
        </Group>

        <View style={styles.footer}>
          <Image source={require("../../../assets/icon.png")} style={styles.logo} accessibilityIgnoresInvertColors accessibilityElementsHidden />
          <Text style={styles.brand}>Qrono</Text>
          <Text style={styles.footerText}>
            Version {RELEASE} ({BUILD ?? "—"})
          </Text>
          <Text style={styles.footerSmall}>{detail}</Text>
          <View style={styles.legal}>
            <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${SITE}/terms`)} hitSlop={8} accessibilityRole="link">
              <Text style={styles.footerText}>Terms</Text>
            </Pressable>
            <Text style={styles.footerText}>·</Text>
            <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${SITE}/privacy`)} hitSlop={8} accessibilityRole="link">
              <Text style={styles.footerText}>Privacy Policy</Text>
            </Pressable>
          </View>
          <Pressable onPress={() => router.push("/delete-account")} style={styles.deleteLink} accessibilityRole="button">
            <Text style={styles.deleteText}>Delete account</Text>
          </Pressable>
        </View>
      </ScrollView>
      {wide ? (
        <View style={styles.widePane}>
          {pane === "teams" ? (
            <TeamsView embedded />
          ) : pane === "blocked" ? (
            <BlockedView embedded />
          ) : (
            <ScrollView contentContainerStyle={styles.content}>
              <Text style={styles.paneTitle} accessibilityRole="header">
                Notifications
              </Text>
              <Group>
                <Row icon="bell" label="Push notifications" right={status.push === null ? undefined : onOff(status.pushOn)} onPress={() => void status.turnOnPush()} last={!reminders} />
                {reminders ? <Row icon="mail" label="Reminder emails" right={<Value text={reminders} />} onPress={() => setPane("teams")} last /> : null}
              </Group>
              {Platform.OS === "ios" ? (
                <Text style={styles.hint}>iPads don't show Live Activities, so your cues arrive as notifications instead. Reminder emails are set for each team.</Text>
              ) : null}
            </ScrollView>
          )}
        </View>
      ) : null}
      </View>
    </SafeAreaView>
  );
}

/** The one thing that could make you miss a cue, with its fix on the right, where your thumb is. */
function ProblemCard({ problem }: { problem: Problem }) {
  return (
    <View style={styles.problem} accessibilityRole="alert">
      <View style={{ flexDirection: "row", gap: space.md, alignItems: "flex-start" }}>
        <LineIcon name={problem.title.startsWith("Live") ? "bolt" : "bell"} color={tone.warnText} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.problemTitle}>{problem.title}</Text>
          <Text style={styles.problemBody}>{problem.body}</Text>
        </View>
      </View>
      <Pressable onPress={problem.fix} style={({ pressed }) => [styles.fix, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`Turn on. ${problem.title}`}>
        <Text style={styles.fixText}>Turn on</Text>
      </Pressable>
    </View>
  );
}

/** "Edit name" as a row in the identity card; opens in place. */
function NameEditor() {
  const { user, refreshUser } = useAuth();
  const [editing, setEditing] = useState(false);
  const [first, setFirst] = useState(user?.firstName ?? "");
  const [last, setLast] = useState(user?.lastName ?? "");
  const [saving, setSaving] = useState(false);

  if (!editing)
    return (
      <View style={styles.editTop}>
        <Row
          label="Edit name"
          onPress={() => {
            setFirst(user?.firstName ?? "");
            setLast(user?.lastName ?? "");
            setEditing(true);
          }}
          last
        />
      </View>
    );

  async function save() {
    setSaving(true);
    try {
      await api("/auth/me", { method: "PATCH", body: { firstName: first.trim(), lastName: last.trim() } });
      await refreshUser();
      setEditing(false);
    } catch (err) {
      Alert.alert("Couldn't save your name", err instanceof ApiError ? err.message : "Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={[styles.editTop, styles.editor]}>
      <TextInput value={first} onChangeText={setFirst} placeholder="First name" placeholderTextColor="#6b6e78" style={styles.input} autoFocus maxLength={60} textContentType="givenName" />
      <TextInput value={last} onChangeText={setLast} placeholder="Last name" placeholderTextColor="#6b6e78" style={styles.input} maxLength={60} textContentType="familyName" />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.md }}>
        <Button label="Cancel" variant="link" onPress={() => setEditing(false)} />
        <Button label={saving ? "Saving…" : "Save"} onPress={save} disabled={saving || !first.trim() || !last.trim()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wideRow: { flex: 1, flexDirection: "row" },
  wideList: { width: 400, flexGrow: 0 },
  widePane: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: "#1b1d24" },
  paneTitle: { color: colors.text, fontSize: 22, ...font("700") },
  safe: { flex: 1, backgroundColor: "transparent" },
  content: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xxl, gap: space.lg },
  identity: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg },
  avatar: { width: 60, height: 60, borderRadius: 30, backgroundColor: "#3b1f63", borderWidth: 1, borderColor: "rgba(185,138,245,0.5)", alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#e9dbff", fontSize: 21, ...font("700") },
  name: { color: colors.text, fontSize: 19, ...font("700") },
  email: { color: tone.value, fontSize: 14, ...font("400") },
  hint: { color: tone.value, fontSize: 13, lineHeight: 18, marginHorizontal: space.lg, ...font("400") },
  editTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#34353d", marginLeft: space.lg },
  editor: { paddingVertical: space.md, paddingRight: space.lg, gap: space.sm },
  input: { minHeight: 44, borderRadius: radius.md, backgroundColor: "#121317", color: colors.text, paddingHorizontal: space.md, fontSize: 15, ...font("400") },
  problem: { backgroundColor: tone.warnSurface, borderWidth: 1, borderColor: tone.warnBorder, borderRadius: 22, padding: space.lg, gap: space.md },
  problemTitle: { color: colors.text, fontSize: 16, ...font("700") },
  problemBody: { color: tone.warnBody, fontSize: 14, lineHeight: 20, ...font("400") },
  // Right-aligned: closer to the thumb for most people.
  fix: { alignSelf: "flex-end", minHeight: 40, paddingHorizontal: 18, borderRadius: 999, backgroundColor: tone.warnText, justifyContent: "center" },
  fixText: { color: "#1c1606", fontSize: 15, ...font("600") },
  footer: { alignItems: "center", gap: 6, marginTop: space.lg },
  logo: { width: 36, height: 36, borderRadius: 9, opacity: 0.7, marginBottom: 2 },
  brand: { color: "#6b6e78", fontSize: 19, ...font("700") },
  footerText: { color: tone.value, fontSize: 14, ...font("400") },
  footerSmall: { color: "#6b6e78", fontSize: 12, ...font("400") },
  legal: { flexDirection: "row", gap: space.sm, marginTop: 4 },
  deleteLink: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.md },
  deleteText: { color: colors.danger, fontSize: 14, ...font("600") },
});
