# Qrono Sales app icon

The Qrono icon inverted, with a "CRM" badge, so field agents can tell the sales app from
the Qrono app on their phones: a white background (#FFFFFF → #F1ECFB), a deeper violet Q
(#7A4AF2) so it holds up on white, night-coloured eyes (#17112B), and a night pill with
"CRM" in white Inter ExtraBold.

| File | Use |
|---|---|
| `sales-icon-fullbleed.svg` | Master; exported as `apps/sales/assets/icon.png` (no alpha) |
| `sales-android-foreground.svg` / `-background.svg` / `-monochrome.svg` | Android adaptive and themed icon layers (the mark sits inside the 66 dp safe circle) |
| `sales-mark.svg` | Splash screen, on white |
| `play-store-512.png` | Google Play Console upload, when the app moves to Play |

Re-export with `rsvg-convert -w 1024 -h 1024 <file>.svg -o ../../../../apps/sales/assets/<name>.png`
(Inter must be installed for the "CRM" text).
