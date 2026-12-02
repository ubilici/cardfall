# Cardfall

Mobile web app for scanning Magic: The Gathering cards dropped through a **Card Slinger**.
See [SPEC.md](SPEC.md) for the full product spec.

## Status: v0.1 — scanning core (test build)

Implemented:

- **Calibration** — tap the card's 4 corners on the live camera (TL → TR → BR → BL, title side = top),
  fine-tune by dragging (half-speed + magnifier). Read regions (collector info, title) are derived from
  the corners with a perspective transform and can be adjusted under *Details → Adjust read regions*.
  Saved in `localStorage`; ⌖ button recalibrates.
- **Read-quality indicator** — focus (edge sharpness), contrast, glare and resolution (camera px per mm on
  the card) of the collector region, live in calibration and in the scan view.
- **Motion detection** — low-res frame diff of the card zone; a capture fires once the zone has been
  still for 300 ms (configurable) *and* differs from the previous capture. Paused while the edit panel
  or printing picker is open. "Scan now" captures manually.
- **Recognition** — rectified, contrast-normalised, binarised crop of the bottom-left collector info →
  Tesseract (self-hosted, no CDN) → tolerant parser (set code, collector number, rarity, language) →
  set code corrected against Scryfall's set list → `GET /cards/{set}/{number}`.
  Foil is detected from the **shape** of the separator glyph (• disc vs ★ star) because OCR usually drops it.
  Fallback: title OCR → `/cards/named?fuzzy` → printing picker when several printings match.
- **Review window** — card image, Cardmarket EUR / TCGplayer USD, progress bar; tap to pause & edit
  set / number / finish (re-fetches immediately). Undo for the last card.
- **Scan log** (☰) — every capture with OCR text, crops, quality and the decision trail.
  **Export debug JSON** to share failing cases.

Not yet: animations, sounds, holo shimmer, inventory (statuses, filters, CSV export), dashboard,
Card Kingdom prices, offline PWA caching.

## Run locally

```bash
npm install
npm run dev            # http://localhost:5173 (camera works on localhost)
HTTPS=1 npm run dev    # https://<your-lan-ip>:5173 for a phone on the same Wi-Fi (accept the self-signed cert)
npm test               # parser unit tests
npm run build          # → dist/
```

## Deploy

`.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages on every push to `main`
(or manually via *Actions → Deploy to GitHub Pages → Run workflow*).
Enable it once under *Settings → Pages → Source: GitHub Actions*.

## Testing tips (Card Slinger)

1. Fix the phone in the holder, open the app, start the camera, place one card in the zone and calibrate.
2. Open *Details* in calibration: the blue crop must show the two collector lines (`0123 R` / `SET • EN`).
   Aim for *Read quality: Good*; if *Resolution* is yellow/red, try 4K in Settings or the zoom slider.
3. Drop cards. Every scan is listed in ☰ with what OCR read; export the JSON for misreads.
