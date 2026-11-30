import { useEffect, useState } from "react";
import { Keyboard, PanResponder, Platform } from "react-native";

/** The on-screen keyboard's height (0 when hidden), so bars at the bottom can sit above it. */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

/**
 * Spread onto any vertical scroll view: swiping down closes the keyboard. On iPhone the keyboard
 * follows the finger down (like Messages); on Android it closes as the list is dragged.
 */
export const dismissKeyboardOnSwipe = {
  keyboardDismissMode: (Platform.OS === "ios" ? "interactive" : "on-drag") as "interactive" | "on-drag",
};

/**
 * For bars that sit on top of the keyboard (an "Add an item" box, a chat composer): a downward
 * swipe on the bar closes the keyboard, even when there's nothing above it to scroll.
 */
export function swipeDownToDismiss() {
  return PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dy > 10 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderMove: (_e, g) => {
      if (g.dy > 24) Keyboard.dismiss();
    },
  }).panHandlers;
}
