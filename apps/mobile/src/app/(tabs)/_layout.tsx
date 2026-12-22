import { BlurTargetView } from "expo-blur";
import { usePathname } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { useRef, type ComponentRef, type ReactNode } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CalendarIcon, InboxIcon, ProfileIcon } from "../../components/TabIcons";
import { InboxProvider, useInbox } from "../../inbox/InboxProvider";
import { NewProgramMenu } from "../../program/NewProgramMenu";
import { router } from "expo-router";
import { todayKey } from "../../calendar/dates";
import { useLayout } from "../../lib/layout";
import { useCachedApi } from "../../lib/useCachedApi";
import { backdrop, font } from "../../theme";

const LOGO = require("../../../assets/icon.png");

const ACTIVE = "#b98af5"; // Qrono purple, lifted for the dark bar
const INACTIVE = "#f4f5f7";
/*
 * Sized from a side-by-side with Chrome on iOS: the bar is 0.61x our first version's
 * height and icon + label 0.73x. In points: 17 above, 38 of icon and label, 21 below (76 in all).
 * Like Chrome, the labels sit just above the home indicator rather than clearing it.
 */
const BAR_TOP = 17;
const BAR_BOTTOM = 21;
const ICON = 24;
const LABEL_GAP = 2;
const LABEL = 12;
const CORNER = 34; // the page card's rounded bottom, like a phone's curved screen edge

// TabTrigger (asChild) passes its ref through the spread props at runtime; its type for it is wrong.
type TabButtonProps = Omit<TabTriggerSlotProps, "ref"> & { label: string; icon: (color: string) => ReactNode; badge?: string };

/** iPad: one item in the top menu (icon beside label), like the website. */
function TopButton({ label, icon, badge, isFocused, ...props }: TabButtonProps) {
  const color = isFocused ? "#ffffff" : "#a3a9b6";
  return (
    <Pressable
      {...props}
      style={({ pressed }) => [styles.topItem, isFocused && styles.topOn, pressed && styles.pressed]}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
    >
      {icon(isFocused ? ACTIVE : color)}
      <Text style={[styles.topLabel, { color }, isFocused && { ...font("700") }]} allowFontScaling={false}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One tab: icon over label, purple when selected. */
function TabButton({ label, icon, badge, isFocused, ...props }: TabButtonProps) {
  const color = isFocused ? ACTIVE : INACTIVE;
  return (
    <Pressable
      {...props}
      style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
    >
      {icon(color)}
      <Text style={[styles.label, { color }]} allowFontScaling={false}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Events, Inbox and Profile. The page sits on a card whose rounded bottom corners
 * lift off a black-to-purple bar, like the curved edge of a modern phone.
 */
export default function TabsLayout() {
  return (
    <InboxProvider>
      <TabsFrame />
    </InboxProvider>
  );
}

// The triggers must sit right here inside <Tabs>: it reads them from its own
// children to know the routes, and can't see into another component.
function TabsFrame() {
  const insets = useSafeAreaInsets();
  const { data } = useInbox();
  const unread = data?.unread ?? 0;
  const page = useRef<ComponentRef<typeof View>>(null);
  const barBottom = Platform.OS === "ios" ? BAR_BOTTOM : Math.max(insets.bottom, BAR_BOTTOM);
  const barHeight = BAR_TOP + ICON + LABEL_GAP + LABEL + barBottom;
  // The tab being looked at. A screen opened on top changes the path but not the tab.
  const path = usePathname();
  const tab = useRef(path);
  if (path === "/" || path === "/inbox" || path === "/profile") tab.current = path;
  const { wide } = useLayout();
  // Admins and Planners can start a program from the top menu (iPad).
  const { data: teams } = useCachedApi<{ teams: { role: string; status: string }[] }>("/teams", "teams", () => 30 * 60_000);
  const canCreate = (teams?.teams ?? []).some((t) => t.status === "active" && (t.role === "approver" || t.role === "admin"));
  if (wide) {
    // iPad: a menu across the top in place of the bottom bar, with New program on the right.
    return (
      <Tabs style={styles.frame}>
        <TabList style={[styles.top, { paddingTop: insets.top, height: insets.top + 64, paddingLeft: Math.max(insets.left, 24), paddingRight: Math.max(insets.right, 24) }]}>
          <Image source={LOGO} style={styles.logo} accessibilityIgnoresInvertColors accessibilityLabel="Qrono" />
          <View style={styles.topNav}>
            <TabTrigger name="index" href="/" asChild>
              <TopButton label="Events" icon={(c) => <CalendarIcon color={c} size={19} />} />
            </TabTrigger>
            <TabTrigger name="inbox" href="/inbox" asChild>
              <TopButton label="Inbox" icon={(c) => <InboxIcon color={c} count={unread} size={19} />} badge={unread ? `${unread} unread` : undefined} />
            </TabTrigger>
            <TabTrigger name="profile" href="/profile" asChild>
              <TopButton label="Profile" icon={(c) => <ProfileIcon color={c} size={19} />} />
            </TabTrigger>
          </View>
          <View style={{ flex: 1 }} />
          {canCreate ? (
            <Pressable
              onPress={() => router.push({ pathname: "/events/new", params: { day: todayKey() } })}
              style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.newPlus}>+</Text>
              <Text style={styles.newText}>New program</Text>
            </Pressable>
          ) : null}
        </TabList>
        <View style={styles.cardWide}>
          <TabSlot style={styles.slot} />
        </View>
      </Tabs>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {/* The page and the bar together, so the + can blur both (Android only blurs what's in here). */}
      <BlurTargetView ref={page} style={{ flex: 1 }}>
        <Tabs style={styles.frame}>
          <View style={styles.card}>
            <TabSlot style={styles.slot} />
          </View>
          <TabList style={[styles.bar, { paddingBottom: barBottom }]}>
            <TabTrigger name="index" href="/" asChild>
              <TabButton label="Events" icon={(c) => <CalendarIcon color={c} size={ICON} />} />
            </TabTrigger>
            <TabTrigger name="inbox" href="/inbox" asChild>
              <TabButton label="Inbox" icon={(c) => <InboxIcon color={c} count={unread} size={ICON} />} badge={unread ? `${unread} unread` : undefined} />
            </TabTrigger>
            <TabTrigger name="profile" href="/profile" asChild>
              <TabButton label="Profile" icon={(c) => <ProfileIcon color={c} size={ICON} />} />
            </TabTrigger>
          </TabList>
        </Tabs>
      </BlurTargetView>
      {tab.current === "/" ? <NewProgramMenu bottom={barHeight + 20} blurTarget={page} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Painted behind everything: shows at the card's corners and under the tabs.
  frame: {
    flex: 1,
    backgroundColor: "#0b0810",
    experimental_backgroundImage: "linear-gradient(180deg, #0d0a12 0%, #0d0a12 70%, #1c0d2e 88%, #2e1150 100%)",
  },
  card: {
    ...backdrop,
    borderBottomLeftRadius: CORNER,
    borderBottomRightRadius: CORNER,
    overflow: "hidden",
    // A hairline and soft shadow so the curve reads against the bar.
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.12)",
    boxShadow: "0 10px 24px rgba(0,0,0,0.55)",
  },
  slot: { flex: 1 },
  // iPad top menu.
  top: { flexDirection: "row", alignItems: "center", gap: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#1b1d24", backgroundColor: "#0c0c14", experimental_backgroundImage: "linear-gradient(180deg, #141425 0%, #0b0b12 100%)" },
  logo: { width: 32, height: 32, borderRadius: 8 },
  topNav: { flexDirection: "row", gap: 4, marginLeft: 8 },
  topItem: { flexDirection: "row", alignItems: "center", gap: 8, height: 40, paddingHorizontal: 14, borderRadius: 10 },
  topOn: { backgroundColor: "#22232b" },
  topLabel: { fontSize: 16, ...font("500") },
  newButton: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 16, borderRadius: 10, backgroundColor: "#ffffff" },
  newPlus: { color: "#111", fontSize: 20, lineHeight: 22, marginTop: -2, ...font("600") },
  newText: { color: "#111", fontSize: 15, ...font("700") },
  cardWide: { ...backdrop },
  bar: { flexDirection: "row", paddingTop: BAR_TOP, paddingHorizontal: 12, backgroundColor: "transparent" },
  tab: { flex: 1, alignItems: "center", gap: LABEL_GAP },
  pressed: { opacity: 0.6 },
  label: { fontSize: 11, lineHeight: LABEL, ...font("500") },
});
