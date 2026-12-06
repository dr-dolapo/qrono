import { useEffect, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, Text, Vibration, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { colors, font } from "../theme";

export const WHEEL_ROW = 44;
const VISIBLE = 5;

export interface WheelItem {
  key: string | number;
  label: string;
  /** Greyed out (e.g. a time that has passed); landing on it is allowed, the parent decides. */
  dim?: boolean;
}

/**
 * One column of a scroll wheel, like the iPhone Timer: drawn by the app (not the system picker),
 * so it's the same on iPhone and Android. Rows fade and shrink away from the middle; it snaps to
 * a row and reports it when it settles.
 */
export function WheelColumn({
  items,
  index,
  onChange,
  width,
  unit,
  label,
}: {
  items: WheelItem[];
  index: number;
  onChange(index: number): void;
  width: number;
  /** A word beside the selected row, e.g. "min". */
  unit?: string;
  /** For screen readers, e.g. "Hour". */
  label: string;
}) {
  const ref = useRef<ScrollViewInstance>(null);
  const y = useRef(new Animated.Value(index * WHEEL_ROW)).current;
  const current = useRef(index);
  const dragging = useRef(false);
  const lastY = useRef(index * WHEEL_ROW);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (fallback.current && clearTimeout(fallback.current)), []);

  /**
   * Moves the wheel from code (not a finger) and brings the fading with it. The fading follows the
   * scroll position only through scroll reports, and iPhone doesn't always send them when the app
   * moves a wheel itself, above all in the moment it first appears. Then the right number sat in
   * the band but looked faded, and the old one looked chosen. So every move made in code also
   * sets the fading directly.
   */
  const moveTo = (row: number, animated: boolean) => {
    ref.current?.scrollTo({ y: row * WHEEL_ROW, animated });
    y.setValue(row * WHEEL_ROW);
    lastY.current = row * WHEEL_ROW;
  };

  // Start on the chosen row. (Android ignores a scroll view's starting offset, so set it once laid out.)
  const placed = useRef(false);
  const place = () => {
    if (placed.current) return;
    placed.current = true;
    moveTo(current.current, false);
  };

  // The wheel always comes to rest on the value it's given. After every settle (and whenever the
  // value changes from outside: a default, or the screen moving it off a past time), if the row
  // it rests on isn't the value, it rolls to the value. Before, a settle the screen didn't accept
  // (the value stayed the same) left the wheel resting on the wrong row.
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (dragging.current) return;
    if (current.current !== index) {
      current.current = index;
      moveTo(index, true);
    }
  }, [index, settled]);

  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => settleAt(e.nativeEvent.contentOffset.y);
  const settleAt = (offset: number) => {
    if (fallback.current) clearTimeout(fallback.current);
    fallback.current = null;
    const i = Math.max(0, Math.min(items.length - 1, Math.round(offset / WHEEL_ROW)));
    dragging.current = false;
    // Always come to rest exactly on a row, never between two.
    if (Math.abs(offset - i * WHEEL_ROW) > 0.5) ref.current?.scrollTo({ y: i * WHEEL_ROW, animated: true });
    if (i !== current.current) {
      current.current = i;
      if (Platform.OS === "android") Vibration.vibrate(8);
      if (i !== index) onChange(i);
    }
    setSettled((n) => n + 1);
  };

  return (
    <View
      style={{ width, height: WHEEL_ROW * VISIBLE }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: `${items[index]?.label ?? ""}${unit ? ` ${unit}` : ""}` }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => {
        const next = index + (e.nativeEvent.actionName === "increment" ? 1 : -1);
        if (next >= 0 && next < items.length) onChange(next);
      }}
    >
      <Animated.ScrollView
        ref={ref}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ROW}
        // iPhone: never let the system add its own insets (for the header above, the keyboard or
        // the safe area). An inset shifts the rows away from the scroll position, so the wheel
        // looked like it rested between rows, off the middle band, even though the time was right.
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustKeyboardInsets={false}
        automaticallyAdjustsScrollIndicatorInsets={false}
        contentInsetAdjustmentBehavior="never"
        contentInset={{ top: 0, bottom: 0, left: 0, right: 0 }}
        scrollsToTop={false}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: index * WHEEL_ROW }}
        contentContainerStyle={{ paddingVertical: WHEEL_ROW * ((VISIBLE - 1) / 2) }}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], {
          useNativeDriver: true,
          listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => (lastY.current = e.nativeEvent.contentOffset.y),
        })}
        onScrollBeginDrag={() => (dragging.current = true)}
        onMomentumScrollEnd={settle}
        onScrollEndDrag={(e) => {
          // A slow drag with no fling never gets a momentum end on some phones.
          const v = e.nativeEvent.velocity?.y ?? 0;
          if (Math.abs(v) < 0.05) settle(e);
          // If the phone never reports the glide ending, settle anyway where it stopped.
          else fallback.current = setTimeout(() => dragging.current && settleAt(lastY.current), 900);
        }}
        nestedScrollEnabled
        onContentSizeChange={place}
        // Once laid out (and again on a resize), sit on the chosen row with the fading in step: a
        // safety net for anything lost while the wheel was first being set up.
        onLayout={() => !dragging.current && moveTo(current.current, false)}
      >
        {items.map((item, i) => {
          const at = i * WHEEL_ROW;
          const range = [at - 2 * WHEEL_ROW, at - WHEEL_ROW, at, at + WHEEL_ROW, at + 2 * WHEEL_ROW];
          return (
            <Animated.View
              key={item.key}
              style={[
                styles.row,
                {
                  opacity: y.interpolate({ inputRange: range, outputRange: [0.25, 0.5, 1, 0.5, 0.25], extrapolate: "clamp" }),
                  transform: [{ scale: y.interpolate({ inputRange: range, outputRange: [0.8, 0.9, 1, 0.9, 0.8], extrapolate: "clamp" }) }],
                },
              ]}
            >
              <Text style={[styles.text, item.dim && styles.dim]}>{item.label}</Text>
            </Animated.View>
          );
        })}
      </Animated.ScrollView>
      {unit ? (
        <View pointerEvents="none" style={styles.unitWrap}>
          <Text style={styles.unit}>{unit}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The highlighted band behind the middle row, shared by the columns. */
export function WheelBand() {
  return <View pointerEvents="none" style={styles.band} />;
}

const styles = StyleSheet.create({
  row: { height: WHEEL_ROW, alignItems: "center", justifyContent: "center" },
  text: { color: colors.text, fontSize: 24, fontVariant: ["tabular-nums"], ...font("500") },
  dim: { color: "#5b6070" },
  unitWrap: { position: "absolute", top: WHEEL_ROW * 2, height: WHEEL_ROW, right: 0, justifyContent: "center" },
  unit: { color: colors.text, fontSize: 17, ...font("700") },
  band: { position: "absolute", left: 0, right: 0, top: WHEEL_ROW * 2, height: WHEEL_ROW, borderRadius: 12, backgroundColor: "#1b1c22" },
});
