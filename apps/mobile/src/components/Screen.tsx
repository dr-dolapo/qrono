import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useKeyboardHeight, dismissKeyboardOnSwipe } from "../lib/keyboard";
import { space } from "../theme";

/**
 * A scrollable screen that keeps form fields above the keyboard: iOS insets the scroll view and
 * scrolls the field into view; on Android the content gets room for the keyboard so it can scroll.
 */
export function Screen({ children, centered = false }: { children: ReactNode; centered?: boolean }) {
  const keyboard = useKeyboardHeight();
  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.flex}>
        <ScrollView {...dismissKeyboardOnSwipe}
          contentContainerStyle={[styles.content, centered && styles.centered, Platform.OS === "android" && keyboard ? { paddingBottom: keyboard + 24 } : null]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {children}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: space.xl, gap: space.lg },
  centered: { justifyContent: "center" },
});
