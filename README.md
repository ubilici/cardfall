# Cardfall

Mobile web app for scanning Magic: The Gathering cards dropped through a **Card Slinger**.
See [SPEC.md](SPEC.md) for the full product spec.

## Status: v0.1 — scanning core (test build)

Implemented:

- **Calibration** — press **Auto** (finds the card outline in the frame and picks the title side by reading
  the collector line both ways) or tap the card's 4 corners (TL → TR → BR → BL, title side = top);
  fine-tune by dragging (half-speed + magnifier), **Flip 180°** if the title ends up at the bottom. Read regions (collector info, title) are derived from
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

- **Inventory** (tap the card counter) — one entry per printing × finish × condition, each copy with its
  own status (*Keep* / *For sale* / *In deck*) and an optional asking price in EUR or USD.
  Search & filters (name/type, colour, set, rarity, status, price range on a chosen site), sorting.
  New scans get the default status/condition from Settings. Stored in IndexedDB.
- **Prices & totals** — Cardmarket (EUR) and TCGplayer (USD) from Scryfall, Card Kingdom (USD) from MTGJSON,
  each in its own currency (never converted or summed across currencies). Per site: total, for sale, keep,
  in deck, top 10. Prices refresh at most once a day (`/cards/collection`, 75 cards per request).
- **Export** — collection CSV in Moxfield, Archidekt or ManaBox format, plus a for-sale CSV with asking
  prices and all three market prices.

- **Snapshot & sounds** — capture flash + shutter blades + shutter click; the card pops in, foils get an
  animated holographic shimmer. Price sounds are synthesised with Web Audio (no audio files): TCGplayer USD
  (foil price for foils), else Cardmarket EUR, used as-is: `< 1` coin clink, `1–10` cash register,
  `> 10` jackpot (+ sparkles), no price → neutral blip, failed read → soft "nope". Edits replay the sound.
  Volume, mute and a sound preview are in Settings. Respects *reduce motion*.
- **Fly to inventory** — the card shrinks into the counter, which counts up together with the per-site totals.
- Captures with no readable text (e.g. the stack was lifted) are logged but skip the review window.

- **Backup & import** — JSON backup/restore (merge or replace) of inventory, settings and calibration;
  collection CSV import (Moxfield, ManaBox, Archidekt, Cardfall). The app asks the browser for persistent
  storage and nudges when there is no backup from the last 7 days.
- **Offline** — a service worker caches the app and the OCR engine, so the installed app opens and reads cards
  without a connection (Scryfall lookups and prices still need the network). HTML is network-first, so new
  deploys arrive on the next load.

### Card Kingdom prices

Card Kingdom is not in Scryfall. The Pages workflow runs daily (and on every deploy) and executes
`scripts/fetch-ck-prices.mjs`: it downloads MTGJSON `AllPricesToday` and `csv/cardIdentifiers.csv`, maps
MTGJSON uuids to Scryfall ids and publishes 16 small shards (`prices/ck/<first hex char>.json`) next to the
app, with both **retail** (what CK sells for) and **buylist** (what CK pays) prices. The buylist shows as
"buys $x" in the review window and card sheet, and as a "CK buylist" total for the selected inventory tab
(e.g. what CK would pay for everything you marked for sale). The app loads only the shard it needs. If the sync fails, the deploy still goes out and
Card Kingdom shows `—`.

## Run locally

```bash
npm install
npm run dev            # http://localhost:5173 (camera works on localhost)
HTTPS=1 npm run dev    # https://<your-lan-ip>:5173 for a phone on the same Wi-Fi (accept the self-signed cert)
npm test               # unit tests (Vitest)
npm run test:e2e       # build + end-to-end tests (Playwright, fake camera feed, mocked Scryfall)
npm run build          # → dist/
```

## Deploy

`.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages on every push to `main`
(or manually via *Actions → Deploy to GitHub Pages → Run workflow*).
Enable it once under *Settings → Pages → Source: GitHub Actions*.

## Replay tool (tuning on real scans)

`replay.html` (also deployed: `…/cardfall/replay.html`) loads a debug export (Scan log → Export debug JSON),
re-runs OCR, parsing and foil detection on the stored crops and scores them against the final card of each
scan (your corrections count as the truth). It prints set/number/foil accuracy and the ★ "star score" of
foil vs non-foil cards, which is what the foil threshold (0.30) should separate. Headless:

```bash
npm run build
npm run replay -- path/to/cardfall-scans.json
```

## Testing tips (Card Slinger)

1. Fix the phone in the holder, open the app, start the camera, place one card in the zone and calibrate.
2. Open *Details* in calibration: the blue crop must show the two collector lines (`0123 R` / `SET • EN`).
   Aim for *Read quality: Good*; if *Resolution* is yellow/red, try 4K in Settings or the zoom slider.
3. Drop cards. Every scan is listed in ☰ with what OCR read; export the JSON for misreads.
