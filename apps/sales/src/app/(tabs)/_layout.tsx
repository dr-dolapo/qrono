import { Tabs } from "expo-router";
import { Image, type ImageSourcePropType } from "react-native";
import { colors, font } from "../../theme";

const ICONS: Record<string, ImageSourcePropType> = {
  index: require("../../../assets/tab-icons/home.png"),
  prospects: require("../../../assets/tab-icons/prospects.png"),
  claims: require("../../../assets/tab-icons/claims.png"),
  me: require("../../../assets/tab-icons/profile.png"),
};

/** Home, Prospects, Claims and Me. Leaders' reports and team pages are on the CRM website. */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerStyle: { backgroundColor: colors.card },
        headerTitleStyle: { ...font("700"), fontSize: 20, color: colors.text },
        headerShadowVisible: false,
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { ...font("600"), fontSize: 12 },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border, height: 64, paddingTop: 6 },
        tabBarIcon: ({ color }) => <Image source={ICONS[route.name]} style={{ width: 24, height: 24, tintColor: color }} />,
      })}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="prospects" options={{ title: "Prospects" }} />
      <Tabs.Screen name="claims" options={{ title: "Claims" }} />
      <Tabs.Screen name="me" options={{ title: "Me" }} />
    </Tabs>
  );
}
