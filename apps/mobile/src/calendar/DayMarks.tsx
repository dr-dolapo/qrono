import type { ReactNode } from "react";
import { View } from "react-native";
import { colors } from "../theme";

const RING = "rgba(185,138,245,0.7)";

/**
 * The round marker behind a date: filled purple when chosen, a ring for today.
 * Every style is always set (only the colours change), so Android never drops the rounded
 * corners when a day switches between plain, today and chosen. Dropping them showed a square.
 */
export function DayCircle({ size, today, on, children }: { size: number; today: boolean; on: boolean; children: ReactNode }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderColor: today && !on ? RING : "transparent",
        backgroundColor: on ? colors.accent : "transparent",
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </View>
  );
}

/** The dot under a date with events: purple ahead, grey once the day has passed, white when chosen. */
export function dotColor(key: string, today: string, hasEvents: boolean, on: boolean) {
  if (!hasEvents) return "transparent";
  if (on) return colors.text;
  return key < today ? "#5d6170" : "#b98af5";
}
