import { useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useOnline } from "../lib/connectivity";
import { pendingCount, syncError, useSync } from "../lib/sync";
import { STAGE_LABEL, type Stage } from "../lib/types";
import { colors, font, radius, space } from "../theme";

/** A scrolling screen with pull-to-refresh and the offline / waiting-to-send banner. */
export function Screen({ children, onRefresh, refreshing = false, edges = ["left", "right"] }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean; edges?: ("top" | "bottom" | "left" | "right")[] }) {
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      <SyncBanner />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.brand]} /> : undefined}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** "No signal: 3 changes saved on this phone" (or what couldn't be sent). */
export function SyncBanner() {
  useSync();
  const online = useOnline();
  const pending = pendingCount();
  const failed = syncError();
  if (online && pending === 0 && !failed) return null;
  const text = !online
    ? `No connection. ${pending ? `${pending} change${pending === 1 ? "" : "s"} saved on this phone, sent when you're back online.` : "Showing what's saved on this phone."}`
    : pending
      ? `Sending ${pending} change${pending === 1 ? "" : "s"}…`
      : `Not sent: ${failed}`;
  return (
    <View style={[styles.banner, !online ? styles.bannerOffline : failed && !pending ? styles.bannerError : null]} accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

export function Button({ label, onPress, variant = "primary", busy = false, disabled = false, small = false }: { label: string; onPress: () => void; variant?: "primary" | "secondary" | "danger"; busy?: boolean; disabled?: boolean; small?: boolean }) {
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [styles.button, small && styles.buttonSmall, variant === "primary" ? styles.primary : variant === "danger" ? styles.dangerBtn : styles.secondary, (pressed || off) && { opacity: 0.6 }]}
    >
      {busy ? (
        <ActivityIndicator color={variant === "secondary" ? colors.text : colors.onBrand} />
      ) : (
        <Text style={[styles.buttonText, small && { fontSize: 15 }, variant !== "secondary" && { color: colors.onBrand }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, error, hint, secret, ...input }: TextInputProps & { label: string; error?: string; hint?: string; secret?: boolean }) {
  const [hidden, setHidden] = useState(true);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputBox, error ? { borderColor: colors.danger } : null]}>
        <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} selectionColor={colors.brand} secureTextEntry={secret && hidden} style={[styles.input, input.multiline && { minHeight: 88, textAlignVertical: "top" }]} {...input} />
        {secret ? (
          <Pressable onPress={() => setHidden((h) => !h)} accessibilityRole="button" accessibilityLabel={hidden ? "Show password" : "Hide password"} style={styles.show}>
            <Text style={styles.link}>{hidden ? "Show" : "Hide"}</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** A row of choices (one selected). */
export function Chips<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label?: string }) {
  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {options.map((o) => (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="radio" accessibilityState={{ selected: value === o.value }} style={[styles.chip, value === o.value && styles.chipOn]}>
            <Text style={[styles.chipText, value === o.value && { color: colors.onBrand }]}>{o.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export function Check({ label, value, onChange, error }: { label: string; value: boolean; onChange: (v: boolean) => void; error?: string }) {
  return (
    <View style={styles.field}>
      <Pressable onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value }} style={styles.check}>
        <View style={[styles.box, value && styles.boxOn]}>{value ? <Text style={{ color: colors.onBrand, ...font("800") }}>✓</Text> : null}</View>
        <Text style={[styles.body, { flex: 1 }]}>{label}</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const PILL: Record<Stage, { bg: string; fg: string }> = {
  lead: { bg: "#eceaf3", fg: "#3f3d4a" },
  trial: { bg: colors.warnSoft, fg: colors.warn },
  paid: { bg: colors.okSoft, fg: "#0f5132" },
  lost: { bg: "#eeeeee", fg: "#555555" },
  cancelled: { bg: "#fde7e4", fg: "#8a1f14" },
  churned: { bg: "#fde7e4", fg: "#8a1f14" },
};

export function StagePill({ stage, label }: { stage: Stage; label?: string }) {
  return (
    <View style={[styles.pill, { backgroundColor: PILL[stage].bg }]}>
      <Text style={[styles.pillText, { color: PILL[stage].fg }]}>{label ?? STAGE_LABEL[stage]}</Text>
    </View>
  );
}

export function Card({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function Row({ title, subtitle, right, onPress }: { title: string; subtitle?: string; right?: ReactNode; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.background }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.muted} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

export function List({ children }: { children: ReactNode }) {
  const kids = Array.isArray(children) ? children.filter(Boolean) : [children];
  return (
    <View style={styles.list}>
      {kids.map((k, i) => (
        <View key={i} style={i > 0 ? { borderTopWidth: 1, borderTopColor: colors.border } : null}>
          {k}
        </View>
      ))}
    </View>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Notice({ children, kind = "error" }: { children: ReactNode; kind?: "error" | "info" | "success" }) {
  if (!children) return null;
  return (
    <View style={[styles.notice, kind === "error" ? { backgroundColor: colors.dangerSoft } : kind === "success" ? { backgroundColor: colors.okSoft } : { backgroundColor: colors.brandSoft }]}>
      <Text style={[styles.body, { color: kind === "error" ? "#8a1f14" : kind === "success" ? "#0f5132" : "#3d1670" }]}>{children}</Text>
    </View>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={[styles.muted, { textAlign: "center" }]}>{children}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, gap: space.lg, paddingBottom: 48 },
  banner: { paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: colors.brandSoft },
  bannerOffline: { backgroundColor: "#2d2a36" },
  bannerError: { backgroundColor: colors.dangerSoft },
  bannerText: { color: colors.text, fontSize: 14, ...font("500") },
  button: { minHeight: 52, borderRadius: radius.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  buttonSmall: { minHeight: 42, paddingHorizontal: space.md },
  primary: { backgroundColor: colors.brand },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  dangerBtn: { backgroundColor: colors.danger },
  buttonText: { color: colors.text, fontSize: 16, ...font("600") },
  field: { gap: 6 },
  label: { color: colors.text2, fontSize: 15, ...font("600") },
  inputBox: { flexDirection: "row", alignItems: "center", minHeight: 52, borderWidth: 1, borderColor: colors.field, borderRadius: radius.sm, backgroundColor: colors.card },
  input: { flex: 1, color: colors.text, fontSize: 16, paddingHorizontal: space.md, paddingVertical: space.md, ...font("400") },
  show: { paddingHorizontal: space.md, minHeight: 44, justifyContent: "center" },
  link: { color: colors.brandDark, fontSize: 15, ...font("600") },
  error: { color: colors.danger, fontSize: 14, ...font("500") },
  hint: { color: colors.muted, fontSize: 14, ...font("400") },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: "center" },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text2, fontSize: 15, ...font("500") },
  check: { flexDirection: "row", gap: space.md, alignItems: "flex-start", minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.field, alignItems: "center", justifyContent: "center", marginTop: 1 },
  boxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  pill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 13, ...font("600") },
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.lg, gap: space.md },
  cardTitle: { color: colors.text, fontSize: 17, ...font("700") },
  list: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 62, paddingHorizontal: space.lg, paddingVertical: space.md },
  rowTitle: { color: colors.text, fontSize: 16, ...font("600") },
  muted: { color: colors.muted, fontSize: 14, ...font("400") },
  body: { color: colors.text, fontSize: 15, lineHeight: 21, ...font("400") },
  title: { color: colors.text, fontSize: 18, ...font("700"), marginTop: space.sm },
  notice: { borderRadius: radius.sm, padding: space.md },
  empty: { padding: space.lg, borderRadius: radius.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border, backgroundColor: colors.card },
});
