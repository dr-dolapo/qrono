/** Light and high-contrast, like the CRM website: easy to read outdoors. */
export const colors = {
  background: "#f6f6f9",
  card: "#ffffff",
  border: "#e3e2ea",
  field: "#cfcdd8",
  text: "#16151c",
  text2: "#44434d",
  muted: "#6c6b77",
  brand: "#7b2fd0",
  brandDark: "#5b1fa3",
  brandSoft: "#f1e8fc",
  onBrand: "#ffffff",
  danger: "#c0392b",
  dangerSoft: "#fdecea",
  ok: "#18794e",
  okSoft: "#dcf3e6",
  warnSoft: "#fff2d6",
  warn: "#7a4d00",
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = { sm: 10, md: 12, lg: 16 } as const;

const INTER = { "400": "Inter_400Regular", "500": "Inter_500Medium", "600": "Inter_600SemiBold", "700": "Inter_700Bold", "800": "Inter_800ExtraBold" } as const;

/** Inter at a given weight (custom fonts ignore fontWeight on Android). */
export function font(weight: keyof typeof INTER = "400") {
  return { fontFamily: INTER[weight] };
}
