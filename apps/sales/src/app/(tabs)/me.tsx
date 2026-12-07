import * as WebBrowser from "expo-web-browser";
import * as Updates from "expo-updates";
import { Alert, Text } from "react-native";
import { useAuth, useUser } from "../../auth";
import { Button, Card, Screen, styles } from "../../components/ui";
import { CRM_URL } from "../../config";
import { pendingCount, useSync } from "../../lib/sync";
import { ROLE_LABEL } from "../../lib/types";
import { shareCode } from "../../lib/share";

export default function Me() {
  const user = useUser();
  const { logOut } = useAuth();
  useSync();
  const confirmLogOut = () => {
    const pending = pendingCount();
    if (pending === 0) return void logOut();
    // Logging out clears the phone, including changes not yet sent.
    Alert.alert("Changes not sent yet", `${pending} change${pending === 1 ? " hasn't" : "s haven't"} been sent. Logging out now deletes ${pending === 1 ? "it" : "them"}. Wait until you have a connection to keep ${pending === 1 ? "it" : "them"}.`, [
      { text: "Stay logged in", style: "cancel" },
      { text: "Log out anyway", style: "destructive", onPress: () => void logOut() },
    ]);
  };
  return (
    <Screen>
      <Card title={`${user.firstName} ${user.lastName}`.trim()}>
        <Text style={styles.body}>{ROLE_LABEL[user.role]}</Text>
        <Text style={styles.muted}>{user.email}</Text>
        <Text style={styles.body}>
          Agent code: <Text style={{ fontWeight: "700" }}>{user.agentCode}</Text>
        </Text>
        <Button label="Share my code" variant="secondary" onPress={() => shareCode(user.agentCode)} />
      </Card>
      <Card title="On the CRM website">
        <Text style={styles.muted}>
          {user.role === "fsa" ? "Change your name or phone, and see everything in a bigger view." : "Reports, your team, the unassigned pool and claims to decide are on the website."}
        </Text>
        <Button label="Open crm.qrono.co.uk" variant="secondary" onPress={() => void WebBrowser.openBrowserAsync(CRM_URL)} />
      </Card>
      <Button label="Log out" variant="secondary" onPress={confirmLogOut} />
      <Text style={[styles.muted, { textAlign: "center", fontSize: 12 }]}>
        Qrono Sales {Updates.runtimeVersion ? "" : "(development)"} {Updates.updateId ? `· update ${Updates.updateId.slice(0, 8)}` : ""}
      </Text>
    </Screen>
  );
}
