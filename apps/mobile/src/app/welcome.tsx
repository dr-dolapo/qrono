import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { BlurTargetView, BlurView } from "expo-blur";
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { webUrl } from "../config";
import { useLayout } from "../lib/layout";
import { colors, font } from "../theme";

/**
 * The first thing someone sees before they log in: Qrono's own live cards drifting slowly
 * behind "Run your meetings on time", and an arrow. The arrow lifts a panel with Log in and
 * Create an account (accounts are made on qrono.co.uk). Once it's lifted, a pane of frosted
 * glass settles over the cards: they keep drifting behind it, softened, so the eye goes to
 * the title and the buttons.
 */
export default function Welcome() {
  // iPad: the buttons are always showing, on a glass panel beside (or under) the cards.
  return useLayout().wide ? <WideWelcome /> : <PhoneWelcome />;
}

function PhoneWelcome() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [still, setStill] = useState(false);
  const [solid, setSolid] = useState(false);
  const [titleH, setTitleH] = useState(160);
  const lift = useRef(new Animated.Value(0)).current;
  const blurTarget = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setSolid);
    const subs = [
      AccessibilityInfo.addEventListener("reduceMotionChanged", setStill),
      AccessibilityInfo.addEventListener("reduceTransparencyChanged", setSolid),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  const PANEL = 290 + insets.bottom;
  const show = () => {
    setOpen(true);
    Animated.timing(lift, { toValue: 1, duration: still ? 0 : 450, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false }).start();
  };
  const heroHeight = lift.interpolate({ inputRange: [0, 1], outputRange: [height, height - PANEL] });
  const radius = lift.interpolate({ inputRange: [0, 1], outputRange: [0, 38] });
  const arrowFade = lift.interpolate({ inputRange: [0, 0.4], outputRange: [1, 0], extrapolate: "clamp" });
  const panelIn = lift.interpolate({ inputRange: [0, 1], outputRange: [40, 0] });
  // The cards slide up with the title so the lower ones tuck behind the fade, not the words.
  const cardsTop = lift.interpolate({ inputRange: [0, 1], outputRange: [insets.top + 20 * Math.min(width / 390, 1.25), insets.top - 60] });

  // The cards are laid out for a 390-point-wide phone and scaled to fit others.
  const k = Math.min(width / 390, 1.25);

  // The glass pane: from just under the status bar down to 16 points above the title.
  const paneTop = insets.top + 8;
  const paneHeight = Math.max(120, height - PANEL - TITLE_BOTTOM_OPEN - titleH - 16 - paneTop);
  const paneIn = lift.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const paneScale = lift.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] });
  const paneBlur = lift.interpolate({ inputRange: [0, 1], outputRange: [1, PANE_INTENSITY] });
  // 10 points below the glass's top edge, where its rounded corners have mostly curved in.
  const clipTop = lift.interpolate({ inputRange: [0, 1], outputRange: [0, paneTop + 10] });

  return (
    <View style={styles.screen}>
      <Animated.View style={[styles.hero, { height: heroHeight, borderBottomLeftRadius: radius, borderBottomRightRadius: radius }]}>
        {/* On Android the glass can only blur what's inside a BlurTargetView, so the cards (and
            the hero's own background, so the glass isn't see-through) live in one. */}
        <BlurTargetView ref={blurTarget} style={[StyleSheet.absoluteFill, styles.heroBackground]}>
          {/* Once the glass is up, the cards are cut off just under its top edge, so none of them
              pokes out unblurred above it, behind the status bar. */}
          <Animated.View style={[styles.cardsClip, { top: clipTop }]}>
            <Animated.View
              style={[styles.cards, { top: Animated.subtract(cardsTop, clipTop), height: 470 * k }]}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              {CARDS.map((c, i) => (
                <Drift key={i} still={still} delay={c.delay} left={c.left * k} top={c.top * k} rotate={c.rotate} scale={c.scale * k}>
                  {c.body}
                </Drift>
              ))}
            </Animated.View>
          </Animated.View>
        </BlurTargetView>
        {open ? (
          <Animated.View
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={[styles.pane, { top: paneTop, height: paneHeight, opacity: lift, transform: [{ translateY: paneIn }, { scale: paneScale }] }]}
          >
            <View style={styles.paneClip}>
              {solid ? (
                // Reduce Transparency is on: a solid pane, no blur.
                <View style={[StyleSheet.absoluteFill, styles.paneSolid]} />
              ) : (
                <AnimatedBlur
                  intensity={paneBlur}
                  tint={Platform.OS === "ios" ? "systemUltraThinMaterialDark" : "dark"}
                  blurMethod="dimezisBlurViewSdk31Plus"
                  blurTarget={blurTarget}
                  style={StyleSheet.absoluteFill}
                />
              )}
              <View style={[StyleSheet.absoluteFill, styles.paneSheen]} />
              <Image source={require("../../assets/glass-grain.png")} resizeMode="repeat" style={[StyleSheet.absoluteFill, styles.paneGrain]} accessible={false} />
              <View style={styles.paneHighlight} />
            </View>
          </Animated.View>
        ) : null}
        <View style={styles.fade} pointerEvents="none" />
        <View
          style={[styles.titleBlock, { bottom: open ? TITLE_BOTTOM_OPEN : 70 + insets.bottom }]}
          onLayout={(e) => {
            if (open) setTitleH(e.nativeEvent.layout.height);
          }}
        >
          <View style={styles.brand}>
            <Image source={require("../../assets/splash-icon.png")} style={styles.mark} accessibilityIgnoresInvertColors accessible={false} />
            <Text style={styles.brandText}>Qrono</Text>
          </View>
          <Text style={styles.title} accessibilityRole="header">
            Run your{"\n"}meetings{"\n"}
            <Glow text="on time" />
          </Text>
          {!open ? (
            <Animated.View style={{ opacity: arrowFade, marginTop: 26 }}>
              <Pressable
                onPress={show}
                accessibilityRole="button"
                accessibilityLabel="Get started"
                hitSlop={12}
                style={({ pressed }) => [styles.arrow, pressed && { transform: [{ scale: 0.94 }] }]}
              >
                <Image source={require("../../assets/tab-icons/arrow-down.png")} style={styles.arrowIcon} accessible={false} />
              </Pressable>
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>

      {open ? (
        <Animated.View style={[styles.panel, { paddingBottom: insets.bottom + 28, opacity: lift, transform: [{ translateY: panelIn }] }]}>
          <Text style={styles.pitch}>Plan your program together, then keep every speaker, host and crew member on cue.</Text>
          <Pressable onPress={() => router.push("/login")} accessibilityRole="button" style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
            <Text style={styles.primaryText}>Log in</Text>
          </Pressable>
          <Pressable
            onPress={() => void WebBrowser.openBrowserAsync(webUrl("/signup"))}
            accessibilityRole="button"
            accessibilityHint="Opens the Qrono sign-up page in your browser"
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Create an account</Text>
          </Pressable>
          <Text style={styles.note}>New accounts are set up on qrono.co.uk, then you log in here.</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * iPad: the cards fill the screen (the phone's set, repeated across), and a fixed glass panel
 * holds the title and both buttons: on the right in landscape, where a right thumb rests,
 * centred along the bottom in portrait. Nothing to tap open first.
 */
function WideWelcome() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { landscape } = useLayout();
  const [still, setStill] = useState(false);
  const [solid, setSolid] = useState(false);
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setSolid);
    const subs = [
      AccessibilityInfo.addEventListener("reduceMotionChanged", setStill),
      AccessibilityInfo.addEventListener("reduceTransparencyChanged", setSolid),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  const k = 1.15;
  const tileW = 390 * k;
  const tileH = 470 * k;
  const cols = Math.ceil(width / tileW) + 1;
  const rows = Math.ceil(height / tileH) + 1;
  const panel = landscape
    ? { right: Math.max(insets.right, 0) + 36, top: insets.top + 36, bottom: insets.bottom + 36, width: 440 }
    : { left: (width - Math.min(520, width - 72)) / 2, bottom: insets.bottom + 36, width: Math.min(520, width - 72), height: 440 };

  return (
    <View style={styles.screen}>
      <BlurTargetView ref={blurTarget} style={[StyleSheet.absoluteFill, styles.heroBackground]}>
        <View style={StyleSheet.absoluteFill} accessible={false} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: rows * cols }, (_, n) => {
            const r = Math.floor(n / cols);
            const c = n % cols;
            // Every other row shifts half a tile, so the copies don't line up.
            const x = c * tileW - (r % 2 ? tileW / 2 : 0);
            const y = insets.top + 10 + r * tileH;
            return CARDS.map((card, i) => (
              <Drift key={`${n}-${i}`} still={still} delay={(card.delay + n * 0.7) % 3} left={x + card.left * k} top={y + card.top * k} rotate={card.rotate} scale={card.scale * k}>
                {card.body}
              </Drift>
            ));
          })}
        </View>
      </BlurTargetView>
      <View style={[styles.widePanel, panel]}>
        <View style={styles.paneClip}>
          {solid ? (
            <View style={[StyleSheet.absoluteFill, styles.paneSolid]} />
          ) : (
            <BlurView
              intensity={PANE_INTENSITY + 15}
              tint={Platform.OS === "ios" ? "systemUltraThinMaterialDark" : "dark"}
              blurMethod="dimezisBlurViewSdk31Plus"
              blurTarget={blurTarget}
              style={StyleSheet.absoluteFill}
            />
          )}
          <View style={[StyleSheet.absoluteFill, styles.paneSheen]} />
          <Image source={require("../../assets/glass-grain.png")} resizeMode="repeat" style={[StyleSheet.absoluteFill, styles.paneGrain]} accessible={false} />
          <View style={styles.paneHighlight} />
        </View>
        <View style={styles.wideBody}>
          <View style={[styles.brand, { alignSelf: "flex-start" }]}>
            <Image source={require("../../assets/splash-icon.png")} style={styles.mark} accessibilityIgnoresInvertColors accessible={false} />
            <Text style={styles.brandText}>Qrono</Text>
          </View>
          <Text style={[styles.title, styles.wideTitle]} accessibilityRole="header">
            Run your meetings{"\n"}
            <Glow text="on time" />
          </Text>
          <Text style={[styles.pitch, styles.widePitch]}>Plan your program together, then keep every speaker, host and crew member on cue.</Text>
          <Pressable onPress={() => router.push("/login")} accessibilityRole="button" style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
            <Text style={styles.primaryText}>Log in</Text>
          </Pressable>
          <Pressable
            onPress={() => void WebBrowser.openBrowserAsync(webUrl("/signup"))}
            accessibilityRole="button"
            accessibilityHint="Opens the Qrono sign-up page in your browser"
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Create an account</Text>
          </Pressable>
          <Text style={[styles.note, styles.widePitch]}>New accounts are set up on qrono.co.uk, then you log in here.</Text>
        </View>
      </View>
    </View>
  );
}

/** How strongly the glass blurs (1–100). On Android it's divided by blurReductionFactor (4). */
const PANE_INTENSITY = 45;
/** Gap between the title block and the bottom of the hero once the panel is up. */
const TITLE_BOTTOM_OPEN = 34;
const AnimatedBlur = Animated.createAnimatedComponent(BlurView);

/** "on time" in a purple-to-pink blend, one letter at a time (no gradient text in React Native). */
function Glow({ text }: { text: string }) {
  const from = [0xc4, 0x8c, 0xff];
  const to = [0xff, 0x7a, 0xc6];
  return (
    <>
      {[...text].map((ch, i) => {
        const t = text.length > 1 ? i / (text.length - 1) : 0;
        const c = from.map((v, j) => Math.round(v + (to[j]! - v) * t));
        return (
          <Text key={i} style={{ color: `rgb(${c.join(",")})` }}>
            {ch}
          </Text>
        );
      })}
    </>
  );
}

/** One card, tilted, floating up and down on a slow six-second loop (still if Reduce Motion is on). */
function Drift({ children, delay, left, top, rotate, scale, still }: { children: ReactNode; delay: number; left: number; top: number; rotate: number; scale: number; still: boolean }) {
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) {
      y.setValue(0);
      return;
    }
    const half = (to: number) => Animated.timing(y, { toValue: to, duration: 3000, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(-14), half(0)]));
    const t = setTimeout(() => loop.start(), delay * 1000);
    return () => {
      clearTimeout(t);
      loop.stop();
    };
  }, [still, delay, y]);
  return <Animated.View style={[styles.card, { left, top, transform: [{ translateY: y }, { rotate: `${rotate}deg` }, { scale }] }]}>{children}</Animated.View>;
}

const cardStyles = StyleSheet.create({
  box: { borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  caption: { color: "rgba(255,255,255,0.85)", fontSize: 11, ...font("600") },
  big: { color: "#fff", fontSize: 34, letterSpacing: -1, ...font("800"), fontVariant: ["tabular-nums"] },
  unit: { fontSize: 13, letterSpacing: 0, color: "rgba(255,255,255,0.8)", ...font("600") },
  mid: { fontSize: 15, lineHeight: 18, marginTop: 2, ...font("800") },
  itemTitle: { color: "#fff", fontSize: 13, ...font("700") },
  small: { color: colors.muted, fontSize: 11, ...font("400") },
  chat: { color: "#fff", fontSize: 12, lineHeight: 16, ...font("400") },
  badge: { color: "#fff", fontSize: 11, letterSpacing: 0.5, ...font("800") },
});

const CARDS: { left: number; top: number; rotate: number; scale: number; delay: number; body: ReactNode }[] = [
  {
    left: 18, top: 30, rotate: -9, scale: 1, delay: 0,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "#460976", width: 170 }]}>
        <Text style={cardStyles.caption}>On now · Keynote</Text>
        <Text style={cardStyles.big}>
          18:24<Text style={cardStyles.unit}> left</Text>
        </Text>
      </View>
    ),
  },
  {
    left: 215, top: 52, rotate: 8, scale: 0.92, delay: 1.2,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "#f5b301", width: 150 }]}>
        <Text style={[cardStyles.caption, { color: "#1c1300", ...font("700") }]}>Your part</Text>
        <Text style={[cardStyles.mid, { color: "#1c1300" }]}>You're on in{"\n"}about 4 min</Text>
      </View>
    ),
  },
  {
    left: 40, top: 182, rotate: 6, scale: 0.9, delay: 0.6,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "#15803d", width: 160 }]}>
        <Text style={cardStyles.caption}>You're on now</Text>
        <Text style={[cardStyles.big, { fontSize: 30 }]}>22:10</Text>
      </View>
    ),
  },
  {
    left: 222, top: 196, rotate: -7, scale: 0.95, delay: 1.8,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "#c62828", width: 140 }]}>
        <Text style={cardStyles.caption}>Over time · Panel</Text>
        <Text style={[cardStyles.big, { fontSize: 30 }]}>+3:12</Text>
      </View>
    ),
  },
  {
    left: 120, top: 322, rotate: -3, scale: 0.88, delay: 0.9,
    body: (
      <View style={[cardStyles.box, cardStyles.row, { backgroundColor: "#161021", borderColor: "#2a2040", borderWidth: 1, width: 200 }]}>
        <View style={{ flex: 1 }}>
          <Text style={cardStyles.itemTitle}>Tea break</Text>
          <Text style={cardStyles.small}>Volunteers</Text>
        </View>
        <Text style={cardStyles.small}>15 min</Text>
      </View>
    ),
  },
  {
    left: -14, top: 364, rotate: 11, scale: 0.8, delay: 2.2,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "#3a1866", borderColor: "#4b2280", borderWidth: 1, width: 150 }]}>
        <Text style={cardStyles.chat}>Mics 2 and 3 are on stage.</Text>
      </View>
    ),
  },
  {
    left: 262, top: 360, rotate: 12, scale: 0.8, delay: 1.5,
    body: (
      <View style={[cardStyles.box, { backgroundColor: "rgba(255,255,255,0.16)", paddingVertical: 7, paddingHorizontal: 11, borderRadius: 12 }]}>
        <Text style={cardStyles.badge}>DELAYED 10 MIN</Text>
      </View>
    ),
  },
];

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  hero: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    overflow: "hidden",
  },
  heroBackground: {
    backgroundColor: "#0a0710",
    experimental_backgroundImage: "radial-gradient(120% 60% at 50% 0%, #2a1450 0%, #0a0710 55%, #000000 100%)",
  },
  // The frosted glass over the cards: a soft shadow outside, the blur, a sheen, a little grain
  // and a bright top edge inside.
  pane: { position: "absolute", left: 14, right: 14, borderRadius: 28, boxShadow: "0px 24px 60px rgba(0, 0, 0, 0.35)" },
  paneClip: { flex: 1, borderRadius: 28, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)" },
  paneSolid: { backgroundColor: "rgba(22,17,34,0.94)" },
  paneSheen: { experimental_backgroundImage: "linear-gradient(160deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.03) 60%)" },
  paneGrain: { width: undefined, height: undefined, opacity: 0.08 },
  paneHighlight: { position: "absolute", top: 0, left: 24, right: 24, height: 1, backgroundColor: "rgba(255,255,255,0.28)" },
  cardsClip: { position: "absolute", left: 0, right: 0, bottom: 0, overflow: "hidden" },
  // iPad: the fixed glass panel and what's on it.
  widePanel: { position: "absolute", borderRadius: 34, boxShadow: "0px 30px 80px rgba(0, 0, 0, 0.45)" },
  wideBody: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, padding: 36, justifyContent: "flex-end", gap: 14 },
  wideTitle: { textAlign: "left", fontSize: 44, lineHeight: 46, marginTop: 6, marginBottom: 4 },
  widePitch: { textAlign: "left" },
  cards: { position: "absolute", left: 0, right: 0 },
  card: {
    position: "absolute",
    borderRadius: 16,
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 18 },
    elevation: 10,
  },
  // Fades the cards into black behind the title.
  fade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 340, experimental_backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0) 0%, #000000 45%)" },
  titleBlock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  brand: { flexDirection: "row", alignItems: "center", gap: 7 },
  mark: { width: 22, height: 22 },
  brandText: { color: colors.muted, fontSize: 14, ...font("700") },
  title: { color: "#fff", fontSize: 40, lineHeight: 42, letterSpacing: -1.2, textAlign: "center", marginTop: 12, ...font("800") },
  arrow: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
    experimental_backgroundImage: "linear-gradient(135deg, #a44be9 0%, #ff7ac6 100%)",
  },
  arrowIcon: { width: 24, height: 24, tintColor: "#fff" },
  panel: { position: "absolute", left: 24, right: 24, bottom: 0, gap: 12 },
  pitch: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: "center", marginBottom: 6, ...font("400") },
  primary: { height: 52, borderRadius: 26, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#111", fontSize: 16, ...font("700") },
  secondary: { height: 52, borderRadius: 26, backgroundColor: "#1f2027", alignItems: "center", justifyContent: "center" },
  secondaryText: { color: "#fff", fontSize: 16, ...font("700") },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  note: { color: "#6d7180", fontSize: 12, textAlign: "center", marginTop: 6, ...font("400") },
});
