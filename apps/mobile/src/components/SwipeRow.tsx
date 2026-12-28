import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, Vibration, View } from "react-native";
import { colors, font } from "../theme";

/** Only one row stays open at a time: opening one closes the last. */
let closeOpen: (() => void) | null = null;

export interface SwipeAction {
  label: string;
  /** "danger" needs a press and hold (2 seconds) before it runs. */
  tone?: "plain" | "danger";
  onPress: () => void | Promise<void>;
}

const ACTION_W = 96;

/**
 * A row you can swipe left to show its actions behind it (built on PanResponder, so it ships
 * over the air). Swipe past halfway to keep it open; tap the row or swipe back to close.
 */
export function SwipeRow({ actions, children, radius = 16 }: { actions: SwipeAction[]; children: ReactNode; radius?: number }) {
  const width = actions.length * ACTION_W;
  const x = useRef(new Animated.Value(0)).current;
  const open = useRef(false);

  const settle = (to: number) => {
    open.current = to !== 0;
    if (open.current) {
      if (closeOpen && closeOpen !== close) closeOpen();
      closeOpen = close;
    } else if (closeOpen === close) closeOpen = null;
    Animated.spring(x, { toValue: to, useNativeDriver: true, bounciness: 4, speed: 18 }).start();
  };
  const close = () => settle(0);
  useEffect(() => () => void (closeOpen === close && (closeOpen = null)), []);

  const pan = useRef(
    PanResponder.create({
      // Only take over for a clearly sideways drag, so the list still scrolls.
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const base = open.current ? -width : 0;
        const next = Math.min(0, base + g.dx);
        // A little give past the end.
        x.setValue(next < -width ? -width + (next + width) * 0.25 : next);
      },
      onPanResponderRelease: (_, g) => {
        const base = open.current ? -width : 0;
        const at = base + g.dx;
        settle(at < -width / 2 || g.vx < -0.5 ? -width : 0);
      },
      onPanResponderTerminate: () => settle(open.current ? -width : 0),
    }),
  ).current;

  return (
    <View style={[styles.wrap, { borderRadius: radius }]}>
      <View style={[styles.actions, { width }]}>
        {actions.map((a) =>
          a.tone === "danger" ? <HoldAction key={a.label} action={a} onDone={close} /> : <PlainAction key={a.label} action={a} onDone={close} />,
        )}
      </View>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers}>
        {children}
        {/* While open, a tap on the row closes it instead of opening the item. */}
        <OpenShield x={x} onPress={close} />
      </Animated.View>
    </View>
  );
}

function OpenShield({ x, onPress }: { x: Animated.Value; onPress: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = x.addListener(({ value }) => setShown(value < -4));
    return () => x.removeListener(id);
  }, [x]);
  return shown ? <Pressable style={StyleSheet.absoluteFill} onPress={onPress} accessibilityLabel="Close actions" /> : null;
}

function PlainAction({ action, onDone }: { action: SwipeAction; onDone: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.action, styles.plain, pressed && { opacity: 0.7 }]}
      onPress={async () => {
        onDone();
        await action.onPress();
      }}
      accessibilityRole="button"
    >
      <Text style={styles.plainText}>{action.label}</Text>
    </Pressable>
  );
}

/** Press and hold for 2 seconds: a deeper red fills it, then it runs. Letting go early drains it. */
function HoldAction({ action, onDone }: { action: SwipeAction; onDone: () => void }) {
  const fill = useRef(new Animated.Value(0)).current;
  const [holding, setHolding] = useState(false);
  const start = () => {
    setHolding(true);
    Animated.timing(fill, { toValue: 1, duration: 2000, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => {
      if (!finished) return;
      Vibration.vibrate(10);
      setHolding(false);
      fill.setValue(0);
      onDone();
      void action.onPress();
    });
  };
  const stop = () => {
    setHolding(false);
    Animated.timing(fill, { toValue: 0, duration: 200, useNativeDriver: false }).start();
  };
  return (
    <Pressable style={[styles.action, styles.danger]} onPressIn={start} onPressOut={stop} accessibilityRole="button" accessibilityLabel={`${action.label}: press and hold`}>
      <Animated.View style={[styles.fill, { width: fill.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />
      <Text style={[styles.dangerText, holding && { color: "#ffd5d8" }]}>{holding ? "Hold…" : action.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: "hidden" },
  actions: { position: "absolute", top: 0, bottom: 0, right: 0, flexDirection: "row" },
  action: { width: ACTION_W, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  plain: { backgroundColor: "#2a2b33" },
  plainText: { color: colors.text, fontSize: 14, ...font("600") },
  danger: { backgroundColor: "#1f1114" },
  dangerText: { color: "#d48a90", fontSize: 14, ...font("600") },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: "#5c2026" },
});
