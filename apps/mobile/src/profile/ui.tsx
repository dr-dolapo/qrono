import type { ReactNode } from "react";
import { Image, type ImageSourcePropType, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, font, space } from "../theme";

/**
 * Profile's line icons: white PNGs made from the SVGs in assets/profile-icons, tinted grey.
 * One colour for all of them, so the only colour on the screen is the warning when something's off.
 */
const ICONS = {
  bell: require("../../assets/profile-icons/bell.png") as ImageSourcePropType,
  bolt: require("../../assets/profile-icons/bolt.png") as ImageSourcePropType,
  mail: require("../../assets/profile-icons/mail.png") as ImageSourcePropType,
  team: require("../../assets/profile-icons/team.png") as ImageSourcePropType,
  shield: require("../../assets/profile-icons/shield.png") as ImageSourcePropType,
  help: require("../../assets/profile-icons/help.png") as ImageSourcePropType,
  refresh: require("../../assets/profile-icons/refresh.png") as ImageSourcePropType,
  logout: require("../../assets/profile-icons/logout.png") as ImageSourcePropType,
  pencil: require("../../assets/profile-icons/pencil.png") as ImageSourcePropType,
  chevron: require("../../assets/profile-icons/chevron.png") as ImageSourcePropType,
};
export type IconName = keyof typeof ICONS;

export const tone = {
  group: "#1c1d22",
  divider: "#26272e",
  icon: "#c9cad1",
  value: "#8e8e96",
  warn: "#f5a524",
  warnText: "#fbd56b",
  warnBody: "#d9c48a",
  warnSurface: "#1c1606",
  warnBorder: "#4d3a07",
};

export function LineIcon({ name, color = tone.icon, size = 22 }: { name: IconName; color?: string; size?: number }) {
  return (
    <Image
      source={ICONS[name]}
      style={{ width: size, height: size, tintColor: color }}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

/** A rounded group of rows, with an optional heading above it. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      {title ? (
        <Text style={styles.groupTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <View style={styles.group}>{children}</View>
    </View>
  );
}

/** A row's value on the right: grey, or amber with a dot when it's something to fix. */
export function Value({ text, warn = false }: { text: string; warn?: boolean }) {
  return (
    <View style={styles.valueWrap}>
      {warn ? <View style={styles.dot} /> : null}
      <Text style={[styles.value, warn && { color: tone.warnText }]}>{text}</Text>
    </View>
  );
}

interface RowProps {
  icon?: IconName;
  label: string;
  sub?: string;
  /** Shown on the right, before the chevron. */
  right?: ReactNode;
  onPress?: () => void;
  /** Hide the chevron (rows that act straight away, or hold a switch). */
  chevron?: boolean;
  last?: boolean;
  accessibilityLabel?: string;
}

export function Row({ icon, label, sub, right, onPress, chevron = !!onPress, last = false, accessibilityLabel }: RowProps) {
  const body = (
    <>
      {icon ? (
        <View style={styles.iconBox}>
          <LineIcon name={icon} />
        </View>
      ) : null}
      <View style={[styles.rowBody, !last && styles.divider]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.label}>{label}</Text>
          {sub ? <Text style={styles.sub}>{sub}</Text> : null}
        </View>
        {right}
        {chevron ? <LineIcon name="chevron" color="#6b6e78" size={16} /> : null}
      </View>
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: "#24252b" }]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {body}
    </Pressable>
  );
}

/** "‹ Profile" and a big title, for the screens one tap in from Profile. */
export function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={{ gap: space.sm }}>
      <Pressable onPress={onBack} hitSlop={10} style={{ alignSelf: "flex-start", minHeight: 32, justifyContent: "center" }} accessibilityRole="button" accessibilityLabel="Back to Profile">
        <Text style={{ color: "#c48cff", fontSize: 16, ...font("600") }}>‹ Profile</Text>
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 30, ...font("800") },
  groupTitle: { color: tone.value, fontSize: 14, ...font("600"), marginLeft: space.lg, marginTop: space.sm },
  group: { backgroundColor: tone.group, borderRadius: 24, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: space.lg, minHeight: 56 },
  iconBox: { width: 24, alignItems: "center" },
  rowBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch", paddingVertical: space.md, paddingRight: space.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#34353d" },
  label: { color: colors.text, fontSize: 16, ...font("500") },
  sub: { color: tone.value, fontSize: 13, lineHeight: 18, ...font("400") },
  valueWrap: { flexDirection: "row", alignItems: "center", gap: 6 },
  value: { color: tone.value, fontSize: 15, ...font("400") },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: tone.warn },
});
