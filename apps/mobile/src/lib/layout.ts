import { useWindowDimensions } from "react-native";

/**
 * Which layout a screen should use, from the window's size, never the device: an iPad in a
 * narrow Split View window gets the phone layout, and a big Android tablet gets the wide one.
 *
 * - wide: at least 768pt across (iPad full screen or half of a big one).
 * - landscape: wide and wider than tall, so panes sit side by side.
 * - roomy: wide enough (1000pt+) for a list beside a detail pane, even in portrait on a big iPad.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const wide = width >= 768;
  return { width, height, wide, landscape: wide && width > height, roomy: width >= 1000 };
}
