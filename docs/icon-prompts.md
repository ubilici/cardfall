# App icon prompts

> **Superseded (2026-12-05):** the app now uses the winged cat-dragon mark in
> [assets/icon/](../assets/icon/). The prompts below are kept for reference.

Chosen direction: **A — a falling card landing inside viewfinder corners** ("drop it and it gets scanned").
The corners match the app's calibrate (frame) icon, and the idea works for both Stand mode and Handheld mode.

Five prompts, from the most minimal (1) to the most detailed (5). Every prompt shares the rules below; paste
the prompt, then the shared constraints, then the negative prompt (or `--no …` in Midjourney).

## Shared rules (for every prompt)

- **Canvas:** 1024 × 1024 px, square, full-bleed background, **no transparency, no rounded corners, no device
  mockup** (iOS and Android round/mask the icon themselves).
- **Safe zone:** everything important inside the central circle of ~80 % diameter (Android maskable crop).
- **Readable at 60 px:** one clear silhouette, high contrast, no hairlines.
- **No text, letters or logos.** No Magic: The Gathering symbols (mana symbols, card back, planeswalker symbol)
  and no fantasy artwork on the card.
- **Palette** (from the app): background near-black navy `#0b0f18` / `#0d0f14`; scan accent cyan `#4cc9f0`;
  foil gradient pink `#ff7eb3` → gold `#ffd166` → aqua `#7afcff` → violet `#b388ff`; optional success green
  `#3ddc97`. Many generators ignore hex codes, so the colours are also named in words.
- **Card proportion:** 63 × 88 mm (5 : 7), rounded corners like a real trading card.

### Shared constraints (append to each prompt)

```
Square 1:1 app icon artwork, full-bleed background edge to edge, no rounded corners, no border, no frame around the icon, not shown on a phone or mockup. Centered composition, all key elements inside the central 80% circle, generous but not empty padding. Must stay readable at 60 pixels. No text, no letters, no logo, no watermark.
```

### Negative prompt

```
text, letters, numbers, words, logo, watermark, signature, mana symbols, fantasy illustration on the card, card back pattern, playing card suits, hands, fingers, phone, device mockup, rounded square icon frame, border, drop shadow outside the canvas, multiple icons, icon grid, clutter, photorealistic table, busy background, low contrast, blurry silhouette
```

Midjourney: add `--ar 1:1 --style raw --v 7 --no text, letters, logo, watermark, mana symbols, hands, phone, mockup, border`
(levels 1–3 also work well with `--stylize 50`; levels 4–5 with `--stylize 150`).
ChatGPT / DALL·E, Ideogram, Firefly: paste prompt + shared constraints, put the negative prompt in the
"avoid" field or as a final sentence: "Avoid: …".

---

## 1. Ultra-minimal (flat, geometric)

```
Ultra-minimal flat vector app icon. A deep near-black navy background (#0b0f18). Four thick cyan (#4cc9f0) corner brackets, like a camera viewfinder, form a square frame in the center. Inside the frame sits one portrait trading card with rounded corners, tilted about 12 degrees clockwise, filled with a smooth holographic gradient running diagonally from pink (#ff7eb3) through gold (#ffd166) and aqua (#7afcff) to violet (#b388ff). The card fills about 55% of the icon height. Pure flat shapes, no shadows, no texture, no lighting effects, crisp geometric edges, bold and iconic like a system app icon.
```

## 2. Minimal + motion

```
Minimal flat vector app icon with a sense of motion. Near-black navy background (#0b0f18) with a very subtle radial lift toward the center. Four bold rounded cyan (#4cc9f0) viewfinder corner brackets frame the center. A portrait trading card with rounded corners is falling into the frame from above, tilted about 15 degrees, its lower half already inside the brackets. The card has a smooth diagonal holographic gradient: pink (#ff7eb3), gold (#ffd166), aqua (#7afcff), violet (#b388ff). Three short, thick, rounded motion lines above the card in the same cyan, fading upward, clearly attached to the card's path. Flat shapes, one very soft contact shadow under the card, clean geometric style, strong silhouette.
```

## 3. Balanced (soft depth, foil star)

```
Modern app icon, clean vector style with soft depth. Background: a smooth gradient from deep navy (#141a2a) at the center to near-black (#0b0f18) at the edges. Four rounded cyan (#4cc9f0) viewfinder corner brackets with a gentle outer glow frame the center. A portrait trading card with rounded corners drops into the frame, tilted about 15 degrees, casting a soft shadow on the background as if just landing. The card face is an iridescent holographic foil gradient (pink #ff7eb3, gold #ffd166, aqua #7afcff, violet #b388ff) with a thin lighter inner border suggesting a card frame, and a single diagonal white light sheen across it. A small four-pointed white sparkle star glints at the card's top-right corner. Two or three short tapered motion streaks above the card, cyan fading to transparent. Polished, friendly, minimal detail, high contrast, readable at small size.
```

## 4. Detailed (glassy, scan line)

```
Premium app icon, semi-3D glossy style. Background: rich deep navy (#121829) with a soft cyan-tinted vignette glow behind the center, fading to near-black (#0b0f18) at the edges. Four thick rounded viewfinder corner brackets in glowing cyan (#4cc9f0), slightly glassy with a bright inner highlight, frame the center. A portrait trading card with rounded corners is caught mid-drop just as it lands in the frame, tilted about 15 degrees, with a subtle motion-blur trail above it. The card is a holographic foil: iridescent pink (#ff7eb3), gold (#ffd166), aqua (#7afcff) and violet (#b388ff) bands with a fine diagonal light streak and a slight rainbow shimmer; a thin pale inner border suggests the card frame, no artwork or text on it. A thin horizontal cyan scan line with a soft glow passes across the card, as if the camera is reading it. A small bright four-pointed sparkle star on the card's top-right corner. Soft contact shadow below the card, gentle rim light on its edges. Clean, polished, depth through lighting, still a bold readable silhouette.
```

## 5. Most detailed (3D render, landed stack)

```
High-end 3D-rendered app icon, cinematic but clean. Background: deep navy (#101626) with a soft volumetric cyan (#4cc9f0) glow rising from the bottom center, fading to near-black (#0b0f18) at the corners, a few faint floating light particles. Four chunky rounded viewfinder corner brackets made of glowing cyan glass with bright edge highlights frame the center. Inside the frame, a short neat stack of two or three dark cards lies flat in slight perspective, as if already landed. The hero card falls onto the stack from above, tilted about 15 degrees, with a light motion-blur trail behind it. The hero card is a premium holographic foil: iridescent pink (#ff7eb3), gold (#ffd166), aqua (#7afcff) and violet (#b388ff) with fine diffraction micro-texture, a sweeping diagonal specular highlight and a thin pearlescent inner border; no artwork, no text. A glowing horizontal cyan scan beam sweeps across the hero card with a soft light spill onto the stack. A crisp four-pointed white sparkle star flares at the card's top-right corner, with a small mint-green (#3ddc97) glint suggesting a successful scan. Soft studio lighting, rim light on card edges, gentle reflections on the brackets, soft contact shadows. Rich detail, but the overall silhouette (brackets + falling card) stays simple and instantly readable at small size.
```

---

## Delivery

Send the chosen image as a file attachment: **1024 × 1024 PNG (or larger, square), no transparency, square
corners**. Claude generates `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon-32.png` and
`assets/icon-1024.png` from it. If several look good, send 2–3 and Claude can preview them at home-screen size.
