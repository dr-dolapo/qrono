import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { loadBlocked, unblockPerson } from "../chat/api";
import { dismissKeyboardOnSwipe } from "../lib/keyboard";
import { Group, Row, SubHeader, tone } from "../profile/ui";
import { colors, font, space } from "../theme";

/** People I've blocked in event chats: their messages are hidden for me. Unblock here. */
export default function Blocked() {
  return <BlockedView />;
}

/** `embedded`: iPad, in the right-hand pane of Profile, with no back button. */
export function BlockedView({ embedded = false }: { embedded?: boolean }) {
  const [blocked, setBlocked] = useState<{ userId: string; name: string }[] | null>(null);
  const load = useCallback(() => {
    loadBlocked()
      .then((r) => setBlocked(r.blocked))
      .catch(() => setBlocked((b) => b ?? []));
  }, []);
  useFocusEffect(load);

  return (
    <SafeAreaView style={styles.safe} edges={embedded ? [] : ["top", "left", "right", "bottom"]}>
      <ScrollView {...dismissKeyboardOnSwipe} contentContainerStyle={styles.content}>
        {embedded ? <Text style={{ color: colors.text, fontSize: 22, ...font("700") }} accessibilityRole="header">Blocked people</Text> : <SubHeader title="Blocked people" onBack={() => router.back()} />}
        <Text style={styles.muted}>Their messages in event chats are hidden for you. Hold a message in an event chat to block its sender.</Text>
        {!blocked ? <ActivityIndicator color={colors.muted} /> : null}
        {blocked?.length === 0 ? <Text style={styles.muted}>You haven't blocked anyone.</Text> : null}
        {blocked?.length ? (
          <Group>
            {blocked.map((b, i) => (
              <Row
                key={b.userId}
                label={b.name}
                last={i === blocked.length - 1}
                right={
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Unblock ${b.name}`}
                    hitSlop={8}
                    onPress={() =>
                      void unblockPerson(b.userId)
                        .then(load)
                        .catch(() => Alert.alert("Couldn't unblock", "Check your connection and try again."))
                    }
                  >
                    <Text style={styles.link}>Unblock</Text>
                  </Pressable>
                }
              />
            ))}
          </Group>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  content: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xxl, gap: space.lg },
  muted: { color: tone.value, fontSize: 14, lineHeight: 20, marginHorizontal: space.sm, ...font("400") },
  link: { color: "#c48cff", fontSize: 15, ...font("600") },
});
