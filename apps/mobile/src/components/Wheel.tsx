import { useEffect, useRef } from "react";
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

  // Start on the chosen row. (Android ignores a scroll view's starting offset, so set it once laid out.)
  const placed = useRef(false);
  const place = () => {
    if (placed.current) return;
    placed.current = true;
    ref.current?.scrollTo({ y: current.current * WHEEL_ROW, animated: false });
  };

  // Follow the value when it changes from outside (a default, or snapping off a past time).
  useEffect(() => {
    if (index === current.current || dragging.current) return;
    current.current = index;
    ref.current?.scrollTo({ y: index * WHEEL_ROW, animated: true });
  }, [index]);

  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.max(0, Math.min(items.length - 1, Math.round(e.nativeEvent.contentOffset.y / WHEEL_ROW)));
    dragging.current = false;
    if (i !== current.current) {
      current.current = i;
      if (Platform.OS === "android") Vibration.vibrate(8);
      onChange(i);
    }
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
        decelerationRate="fast"
        contentOffset={{ x: 0, y: index * WHEEL_ROW }}
        contentContainerStyle={{ paddingVertical: WHEEL_ROW * ((VISIBLE - 1) / 2) }}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })}
        onScrollBeginDrag={() => (dragging.current = true)}
        onMomentumScrollEnd={settle}
        onScrollEndDrag={(e) => {
          // A slow drag with no fling never gets a momentum end on some phones.
          const v = e.nativeEvent.velocity?.y ?? 0;
          if (Math.abs(v) < 0.05) settle(e);
        }}
        nestedScrollEnabled
        onContentSizeChange={place}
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
