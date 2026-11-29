import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MonthSheet } from "../calendar/MonthSheet";
import { fromKey } from "../calendar/dates";
import { WheelBand, WheelColumn } from "../components/Wheel";
import { colors, font } from "../theme";

/** Programs start on the quarter hour. */
const QUARTERS = [0, 15, 30, 45];

/**
 * A date and a start time, phone-first: the date from the month calendar, the time from a
 * scroll wheel (hour, minutes on the quarter hour, AM/PM). Times that have passed are greyed.
 */
export function WhenPicker({
  day,
  minutes,
  onChange,
  clock = "12h",
  earliest,
}: {
  /** "2026-11-29" */
  day: string;
  /** Minutes into the day, on the quarter hour. */
  minutes: number;
  onChange(day: string, minutes: number): void;
  clock?: "12h" | "24h";
  /** The earliest start that can be picked (today, on the quarter hour); earlier times are greyed out. */
  earliest?: { day: string; minutes: number };
}) {
  const [calendar, setCalendar] = useState(false);
  const hour = Math.floor(minutes / 60);
  const quarter = minutes % 60;
  const pm = hour >= 12;
  const before = (m: number) => !!earliest && (day < earliest.day || (day === earliest.day && m < earliest.minutes));

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <Text style={styles.label}>Date</Text>
        <Pressable onPress={() => setCalendar(true)} accessibilityRole="button" accessibilityHint="Opens a calendar" style={({ pressed }) => [styles.field, pressed && { opacity: 0.8 }]}>
          <Text style={styles.fieldText}>{fromKey(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</Text>
          <Text style={styles.change}>Change</Text>
        </Pressable>
      </View>
      <View style={{ gap: 8 }}>
        <Text style={styles.label}>Starts at</Text>
        {/* A scroll wheel, like the iPhone Timer, drawn by the app so Android gets the same. */}
        <View style={styles.wheels}>
          <WheelBand />
          {clock === "24h" ? (
            <WheelColumn
              label="Hour"
              width={80}
              items={Array.from({ length: 24 }, (_, h) => ({ key: h, label: String(h).padStart(2, "0"), dim: before(h * 60 + 45) }))}
              index={hour}
              onChange={(h) => onChange(day, h * 60 + quarter)}
            />
          ) : (
            <WheelColumn
              label="Hour"
              width={80}
              items={Array.from({ length: 12 }, (_, i) => {
                const h = i + (pm ? 12 : 0);
                return { key: i, label: String(i === 0 ? 12 : i), dim: before(h * 60 + 45) };
              })}
              index={hour % 12}
              onChange={(i) => onChange(day, (i + (pm ? 12 : 0)) * 60 + quarter)}
            />
          )}
          <Text style={styles.colon}>:</Text>
          <WheelColumn
            label="Minutes"
            width={80}
            items={QUARTERS.map((m) => ({ key: m, label: String(m).padStart(2, "0"), dim: before(hour * 60 + m) }))}
            index={QUARTERS.indexOf(quarter)}
            onChange={(i) => onChange(day, hour * 60 + QUARTERS[i]!)}
          />
          {clock === "24h" ? null : (
            <WheelColumn
              label="AM or PM"
              width={80}
              items={[
                { key: "am", label: "AM", dim: before(11 * 60 + 45) },
                { key: "pm", label: "PM", dim: before(23 * 60 + 45) },
              ]}
              index={pm ? 1 : 0}
              onChange={(i) => onChange(day, ((hour % 12) + (i === 1 ? 12 : 0)) * 60 + quarter)}
            />
          )}
        </View>
      </View>
      <MonthSheet visible={calendar} selected={day} eventDays={new Set()} onSelect={(d) => (onChange(d, minutes), setCalendar(false))} onClose={() => setCalendar(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wheels: { flexDirection: "row", alignItems: "center", justifyContent: "center", alignSelf: "stretch" },
  colon: { color: colors.text, fontSize: 24, marginHorizontal: 2, marginTop: -2, ...font("600") },
  label: { color: colors.muted, fontSize: 13, ...font("600") },
  field: { minHeight: 50, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: "#0b0c10", paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  fieldText: { color: colors.text, fontSize: 16, ...font("500") },
  change: { color: "#c48cff", fontSize: 14, ...font("600") },
  chip: { height: 42, borderRadius: 21, borderWidth: 1, borderColor: colors.border, backgroundColor: "#16171d", alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14, ...font("600") },
  on: { color: "#fff" },
  past: { opacity: 0.3 },
});
