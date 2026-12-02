# Cardfall

Mobile web app for scanning and inventorying Magic: The Gathering cards dropped through a **Card Slinger**
(a ramp + phone holder: cards land in a fixed zone under the phone and stack up).
Live: <https://ubilici.github.io/cardfall/> · Product spec: [SPEC.md](SPEC.md)

## Status

The v1 feature set from the spec is implemented. What is still open is tuning on real cards (read regions,
foil threshold, quality thresholds), which needs debug exports from real Card Slinger sessions — see
[docs/beklenenler.md](docs/beklenenler.md) for what is needed from the user. Roadmap items from spec §6 are
not started except Card Kingdom buylist prices.

## Features

### Scanning

- **Calibration** — press **Auto** (finds the card outline in the frame and picks the title side by reading
  the collector line both ways) or tap the card's four corners (TL → TR → BR → BL, title side = top).
  Fine-tune by dragging (half speed + magnifier); **Flip 180°** if the title ends up at the bottom. The read
  regions (collector line, title) follow from the corners via a perspective transform and can be adjusted
  under *Details → Adjust read regions*. Zoom slider where the camera supports it. Saved in `localStorage`;
  ⌖ recalibrates.
- **Read-quality indicator** — focus (edge sharpness), contrast, glare and resolution (camera px per mm on
  the card) of the collector region, live in calibration and in the scan view.
- **Motion detection** — low-res frame diff of the card zone; a capture fires once the zone has been still
  for 300 ms (configurable) *and* differs from the previous capture. Paused while editing or choosing a
  printing. **Scan now** captures manually. Captures with no readable text (e.g. the stack was lifted) are
  logged but open no review window.
- **Recognition** — rectified, contrast-normalised crop of the bottom-left collector line → Tesseract
  (self-hosted, no CDN) → tolerant parser (set code, collector number, rarity, language) → set code
  corrected against Scryfall's set list → `GET /cards/{set}/{number}`.
  Fallback: title OCR → `/cards/named?fuzzy` → printing picker when several printings match.
- **Foil** — read from the *shape* of the separator glyph (• disc = non-foil, ★ star = foil), because OCR
  usually drops it. Only a clear star counts as foil (a false foil inflates the value); detection can be
  switched off in Settings.
- **Snapshot & review** — flash, shutter blades and click; the card pops in large, foils get an animated
  holographic shimmer. Prices: Cardmarket (EUR), TCGplayer (USD), Card Kingdom (USD, with its buylist as
  "buys $x"). A ~1.5 s progress bar runs; **tap to pause and edit** set code, number and finish (re-fetches
  and replays the sound immediately). **From The List?** switches to the Scryfall `plst` printing and back.
- **Price sounds** — synthesised with Web Audio (no audio files). TCGplayer USD (foil price for foils), else
  Cardmarket EUR, used as-is: `< 1` coin clink, `1–10` cash register, `> 10` jackpot with sparkles, no price
  → neutral blip, failed read → soft "nope". Mute, volume and a preview are in Settings.
- **Fly to inventory** — the card shrinks into the counter, which counts up with the per-site totals.
  **Undo** removes the last card; any scan can also be undone from the scan log.
- **Scan log** (☰) — every capture with OCR text, crops, quality and the decision trail.
  **Export debug JSON** includes the setup (camera, resolution, settings, read regions) for remote tuning.

### Inventory & prices

- **Inventory** (tap the card counter) — one entry per printing × finish × condition; each copy has its own
  status (*Keep* / *For sale* / *In deck*) and an optional asking price in EUR or USD. The screen is kept
  minimal: card count and per-site values, search, status tabs, newest first, **Top 10 ›**. Tapping a card
  opens its sheet (finish, condition, copies, statuses, asking prices). Exports, import, backup and price
  refresh live in the **⋯** menu. New scans get the default status/condition from Settings.
- **Prices & totals** — each marketplace in its own currency, never converted or summed across currencies:
  Cardmarket EUR and TCGplayer USD from Scryfall, Card Kingdom USD (retail + buylist) from MTGJSON. Values
  follow the selected tab (all / keep / for sale / in deck); the "CK buylist" value shows what Card Kingdom
  would pay. Prices refresh at most once a day (`/cards/collection`, 75 cards per request). A note appears
  when Card Kingdom data is missing or more than two days old.
- **Export** — collection CSV in Moxfield, Archidekt or ManaBox format; for-sale CSV with asking prices, all
  three market prices and the CK buylist.
- **Import** — collection CSVs from Moxfield, ManaBox, Archidekt or Cardfall (columns matched by header;
  rows Scryfall cannot find are listed with line numbers).
- **Backup** — JSON backup/restore (merge or replace) of inventory, settings and calibration. The app asks
  the browser for persistent storage and nudges when there is no backup from the last 7 days. Everything is
  stored only on the device (IndexedDB + `localStorage`).

### App

- Installable PWA; a service worker caches the app and the OCR engine so the installed app opens and reads
  cards offline (Scryfall lookups and prices still need the network). The page is network-first, so new
  deploys arrive on the next load.
- Respects *reduce motion*; no text selection / long-press menus outside form fields.

### Card Kingdom prices

Card Kingdom is not in Scryfall. The Pages workflow runs daily (and on every deploy) and executes
`scripts/fetch-ck-prices.mjs`: it downloads MTGJSON `AllPricesToday` and `csv/cardIdentifiers.csv`, maps
MTGJSON uuids to Scryfall ids and publishes 16 shards (`prices/ck/<first hex char>.json`, ~355 KB each) next
to the app, each row holding retail and buylist prices per finish. The app loads only the shard it needs.
If the sync fails, the deploy still goes out and Card Kingdom shows `—`.

## Development

```bash
npm install
npm run dev            # http://localhost:5173 (the camera works on localhost)
HTTPS=1 npm run dev    # https://<your-lan-ip>:5173 for a phone on the same Wi-Fi (accept the self-signed cert)
npm test               # unit tests (Vitest, test/)
npm run test:e2e       # build + end-to-end tests (Playwright, e2e/)
npm run build          # → dist/
```

The end-to-end tests feed synthetic Card Slinger videos (rendered in `e2e/scene.ts`) into Chromium's fake
camera and mock Scryfall, then run the real app: scanning and sounds, undo, empty zone, foil and jackpot,
name fallback and printing picker, manual and Auto calibration, inventory, backup/restore, CSV import,
offline mode and Card Kingdom buylist. `@playwright/test` is pinned to 1.63.0.

### CI & deploy

- **CI** (`.github/workflows/ci.yml`) — unit + e2e tests on every branch push and pull request; when
  `scripts/fetch-ck-prices.mjs` changes, it is also run against live MTGJSON data.
- **Deploy** (`.github/workflows/deploy.yml`) — on every push to `main`, daily (fresh Card Kingdom prices)
  and on demand: unit tests, build, e2e tests (**a red run blocks the deploy**), Card Kingdom sync, then
  GitHub Pages. Pages must be enabled once under *Settings → Pages → Source: GitHub Actions*.

### Replay tool (tuning on real scans)

`replay.html` (deployed at `…/cardfall/replay.html`) loads a debug export, re-runs OCR, parsing and foil
detection on the stored crops and scores them against each scan's final card (your corrections count as the
truth). It reports set/number/foil accuracy and the ★ "star score" of foil vs non-foil cards — the foil
threshold (0.30) should separate the two. Headless:

```bash
npm run build
npm run replay -- path/to/cardfall-scans.json
```

### Code map

| Path | What |
|---|---|
| `src/main.ts` | App wiring: camera, motion → capture → recognition → review → inventory |
| `src/camera.ts`, `src/motion.ts` | Camera stream, frame grabbing, motion detector |
| `src/geometry.ts`, `src/imageproc.ts`, `src/cornerDetect.ts` | Homography, warping, quality metrics, Auto corner detection |
| `src/ocr.ts`, `src/parse.ts`, `src/recognize.ts` | Tesseract, collector-line parser, recognition pipeline |
| `src/scryfall.ts`, `src/prices.ts` | Scryfall client, Card Kingdom shards, daily price refresh |
| `src/inventory.ts`, `src/csv.ts`, `src/importer.ts`, `src/backup.ts` | Inventory model/store, CSV export/import, backup |
| `src/session.ts`, `src/sound.ts`, `src/store.ts` | Scan log + debug export, Web Audio sounds, settings/calibration storage |
| `src/ui/*` | Calibration, review, inventory, scan log, settings, effects |
| `src/replay.ts`, `replay.html`, `scripts/replay.mjs` | Replay tool |
| `scripts/fetch-ck-prices.mjs` | Card Kingdom extract from MTGJSON |
| `public/sw.js` | Service worker |

## Testing tips (Card Slinger)

1. Fix the phone in the holder, open the app, start the camera, put one card in the zone and press **Auto**
   in calibration (or tap the corners).
2. Open *Details*: the blue crop must show the two collector lines (`0123 R` / `SET • EN`). Aim for
   *Read quality: Good*; if *Resolution* is yellow/red, try 4K in Settings or the zoom slider.
3. Drop cards. Correct misreads in the review window; every scan is in ☰ — export the debug JSON and
   check it with the replay tool (or send it over, see [docs/beklenenler.md](docs/beklenenler.md)).

## Data sources

Card data and images: [Scryfall](https://scryfall.com) (API, rate-limited client-side). Card Kingdom prices:
[MTGJSON](https://mtgjson.com). Prices are daily, near-mint, for information only.
Cardfall is unofficial fan software, not affiliated with or endorsed by Wizards of the Coast, Scryfall,
MTGJSON, Cardmarket, TCGplayer or Card Kingdom. Magic: The Gathering and its card images are © Wizards of
the Coast.
