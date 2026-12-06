<div align="center">

<img src="assets/icon/mark-foil.png" width="120" alt="Cardfall icon">

# Cardfall

**Scan and inventory Magic: The Gathering cards as you drop them under your phone.**

[![Deploy](https://github.com/ubilici/cardfall/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/ubilici/cardfall/actions/workflows/deploy.yml)
[![Version](https://img.shields.io/github/package-json/v/ubilici/cardfall?label=version&color=4cc9f0)](package.json)
[![Live app](https://img.shields.io/badge/app-live-3ddc97?logo=githubpages&logoColor=white)](https://ubilici.github.io/cardfall/)
[![PWA](https://img.shields.io/badge/PWA-offline%20ready-5A0FC8?logo=pwa&logoColor=white)](#-app)

[![TypeScript](https://img.shields.io/github/package-json/dependency-version/ubilici/cardfall/dev/typescript?label=TypeScript&logo=typescript&logoColor=white&color=3178C6)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/github/package-json/dependency-version/ubilici/cardfall/dev/vite?label=Vite&logo=vite&logoColor=white&color=646CFF)](https://vite.dev/)
[![Tesseract.js](https://img.shields.io/github/package-json/dependency-version/ubilici/cardfall/tesseract.js?label=Tesseract.js&color=1f6feb)](https://tesseract.projectnaptha.com/)
[![Vitest](https://img.shields.io/github/package-json/dependency-version/ubilici/cardfall/dev/vitest?label=Vitest&logo=vitest&logoColor=white&color=6E9F18)](https://vitest.dev/)
[![Playwright](https://img.shields.io/github/package-json/dependency-version/ubilici/cardfall/dev/@playwright/test?label=Playwright&color=2EAD33)](https://playwright.dev/)
[![Scryfall](https://img.shields.io/badge/data-Scryfall-8a5cf6)](https://scryfall.com/docs/api)
[![MTGJSON](https://img.shields.io/badge/prices-MTGJSON-f59e0b)](https://mtgjson.com/)

[**Open the app**](https://ubilici.github.io/cardfall/) · [Spec](SPEC.md) · [Changelog](CHANGELOG.md) · [Replay tool](https://ubilici.github.io/cardfall/replay.html) · [Plan](docs/plan.md)

<img src="docs/images/calibration.jpg" width="250" alt="Calibration with Auto corner detection">&nbsp;
<img src="docs/images/review.jpg" width="250" alt="Review window with a foil card">&nbsp;
<img src="docs/images/inventory.jpg" width="250" alt="Inventory">

<sub>Calibration (Auto) · review window (foil, jackpot) · inventory — synthetic test cards</sub>

</div>

Cardfall is a mobile web app for a **drop stand** — a ramp with a phone holder above it: cards slide down, land in
a fixed zone under the phone and stack up. It watches the zone, captures each card as it lands, reads the set code and collector
number with OCR, looks the card up on Scryfall and adds it to your inventory with Cardmarket, TCGplayer and
Card Kingdom prices, price history — with a shutter, a price sound and a little flight into the counter.

## 📌 Status

The v1 feature set from the spec is implemented and has had a first round of feedback from a real device
(iPhone on a drop stand). Still open: tuning on more real cards — read regions, the foil threshold, quality
thresholds — which needs debug exports from real sessions (see
[docs/needed-from-user.md](docs/needed-from-user.md)). Next up: the spec §6 roadmap (see
[docs/plan.md](docs/plan.md)).

**Native iOS app (in progress):** [`ios/`](ios/README.md) holds a native iPhone version with the same features.
It uses Apple Vision for text recognition (the Live Text engine), a better camera pipeline (macro lens switching,
4K, focus locked on the collector line) and haptics. It is built in GitHub Actions and installed from the
site's `ios/` page as an ad hoc build (TestFlight is paused). Backups move between the web app and the iOS app.

## ✨ Features

### 📷 Scanning

- **Scan mode** (Settings → Scan mode):
  - **Card drop** (default) is the phone fixed over a drop stand, one-time calibration and automatic capture
    as each card lands. Everything below about calibration and motion detection is this mode.
  - **Free scan** needs no stand and no calibration: hold the phone over a card and tap it on the screen. The
    app finds the card outline in that frame and picks the title side by reading the collector line both ways
    round. It then reads the card like a drop, with the same review, sounds and inventory. *Scan now* does the
    same without a tap. On iOS the tap also focuses there and scans only the card under the finger (never a
    neighbour).
- **Calibration** — press **Auto** (finds the card outline in the frame and picks the title side by reading
  the collector line both ways) or tap the card's four corners (TL → TR → BR → BL, title side = top).
  On iOS a small card drawing at the top shows which corner to tap next (placed ones green, the next one pulsing).
  Fine-tune by dragging (half speed + magnifier); if the title side is wrong, **Reset** and tap the corners.
  The read regions (collector line, title) follow from the corners via a perspective transform and can be
  adjusted under *Details → Adjust read regions* (Details appears with **Advanced** on). Saved in
  `localStorage`. The calibrate button (frame icon) recalibrates and stays lit while calibrating.
  The sheet keeps a fixed layout: hint + **Auto** on top, the quality label with **Zoom − 1.0× +** on its
  right, and **Cancel / Reset / Save** at the bottom. Zoom (where the camera supports it; greyed out otherwise)
  starts at 1.0×, steps by 0.1 (hold to repeat) and scales the picture about its centre, so the corners move
  with the card. The saved zoom is reapplied whenever the camera starts.
- **Read-quality indicator** — focus (edge sharpness), contrast, glare and resolution (camera px per mm on
  the card) of the collector region, live in calibration and in the scan view.
- **Motion detection** — low-res frame diff of the card zone; a capture fires once the zone has been still
  for 300 ms (configurable) *and* differs from the previous capture. Paused while editing or choosing a
  printing. **Tap the camera picture** to pause automatic capture (status *Paused*, a faint pause sign), tap
  again to resume (a play sign flashes).
  **Scan now** captures manually. Captures with no readable text (e.g. the stack was lifted) are
  logged but open no review window.
- **Recognition** — rectified, contrast-normalised crop of the bottom-left collector line → Tesseract
  (self-hosted, no CDN) → tolerant parser (set code, collector number, rarity, language) → set code
  corrected against Scryfall's set list (the set code is expected at the start of its line; garbled language
  codes such as `BN` / `85` for `EN` are tolerated) → `GET /cards/{set}/{number}`.
  Fallback: title OCR → `/cards/named?fuzzy` → printing picker when several printings match.
- **Name check** — after a set code + number match, the title is read too (while Scryfall answers, so it adds
  little time) and compared with the card's name (OCR slips, junk around the name and either face of a
  double-faced card are tolerated). If it clearly names another card — a misread number or set code — the
  review asks **Is this …?** before adding: *Yes*, the card the title names in the same set (if found), or
  *Edit*. Skipped for non-English prints and titles that weren't read clearly.
- **Tokens** — a token's collector line shows its parent set (`T 0006 · FRC`), but Scryfall numbers it in the
  set's token set (`TFRC #6`). With rarity `T` the token set is asked first; and when the name check finds
  that the title names the token of the same number (the `T` is often misread), the token replaces the match.
- **Foil** — read from the *shape* of the separator glyph (• disc = non-foil, ★ star = foil), because OCR
  usually drops or garbles it: the glyph is matched against rendered ★ and • templates (several sizes, blurs
  and sub-pixel shifts), also when OCR glued it to the set code or language (`DOM*EN`). The collector crop is
  averaged over 4 frames at capture (less sensor noise). When ★ vs • stays unclear (blur, tiny glyph, nothing
  measurable between set code and language) and the printing exists both ways, the review window asks
  **Foil?** with one-tap *Yes* / *No* and waits for the answer instead of guessing. Detection can be
  switched off in Settings.
- **Snapshot & review** — flash, shutter blades and click; the card pops in large, foils get an animated
  holographic shimmer. Prices: Cardmarket (EUR), TCGplayer (USD) and Card Kingdom (USD), each with a short
  store mark (**CM**, **TCG**, **CK**) and a **Go ↗** button that opens the card's own page on that store
  (same printing and finish; a name search when the exact page is unknown); stores switched off under
  *Settings → Price sources* are left out. A ~1.5 s progress bar runs; **tap to pause and edit** set code, number and finish (re-fetches
  and replays the sound immediately). **From The List?** switches to the Scryfall `plst` printing and back.
- **Price sounds** — synthesised with Web Audio (no audio files). TCGplayer USD (foil price for foils), else
  Cardmarket EUR, else Card Kingdom USD — only the enabled price sources — used as-is: `< 1` coin clink, `1–10` cash register, `> 10` jackpot with sparkles, no price
  → neutral blip, failed read → soft "nope". Mute, volume and a preview are in Settings.
- **Fly to inventory** — the card shrinks into the counter, which counts up with the per-site totals.
  **Undo** removes the last card; any scan can also be undone from the scan log.
- **Advanced** switch at the bottom of Settings (off by default) keeps the screens simple. It reveals the
  scan log, resolution and motion-detection tuning, OCR debug info in the review window, calibration *Details*
  and every quality chip (otherwise only problems such as *Blurry* or *Glare* show).
- **Scan log** (Settings → Advanced) — every capture with OCR text, crops, quality and the decision trail.
  **Export debug JSON** includes the setup (camera, resolution, settings, read regions) for remote tuning.

### 📦 Inventory & prices

- **Inventory** (tap the card counter) — one entry per printing × finish × condition; each copy has its own
  status (*Keep* / *For sale* / *In deck*) and an optional asking price in EUR or USD. The screen is kept
  minimal: card count and per-store values, search, status tabs (web; hidden on iOS for now), **sort** (recently / oldest added, price high / low, release date
  newest / oldest, name; remembered), **Top 10 ›**, **Movers ›**. Tapping a card opens its sheet: store prices
  with **Go ↗** links, the Card Kingdom buylist, finish, condition, copies, statuses, asking prices and the
  **price history**. Exports, import, backup and price
  refresh live in the **⋯** menu (iOS: Import first, then Export, Prices and Backup, each with the date of
  the last price update / backup). New scans get the default status/condition from Settings.
- **Price sources** (Settings → Price sources) — one switch per store: Cardmarket, TCGplayer, Card Kingdom (all
  on by default, at least one stays on). A store that is off disappears from the review, the counter, the
  inventory totals, the card sheet, Top 10, the price history and the for-sale CSV, and is not used for the price
  sound or the list's headline price (TCGplayer, else Cardmarket, else Card Kingdom). Movers and the 7-day change
  are TCGplayer numbers and show only while TCGplayer is on. Its prices are still kept, so switching a store back
  on shows them right away.
- **Prices & totals** — each marketplace in its own currency, never converted or summed across currencies:
  Cardmarket EUR, TCGplayer USD and Card Kingdom USD (retail + buylist), all from the daily MTGJSON extract
  (Scryfall fills in printings the extract lacks). Values follow the selected tab (all / keep / for sale /
  in deck); the "CK buylist" value shows what Card Kingdom would pay. Under the totals, the collection's
  **7-day change** on TCGplayer. Prices refresh at most once a day. A note appears when the daily data is
  missing or more than two days old.
- **Price history** (card sheet) — the last 7, 30 or 90 days of one store at a time (one currency, one
  axis): current price with its change over the range, a line chart (touch and drag to read a day), low and
  high.
- **Movers** — the cards whose TCGplayer price went up or down most over 7 days, sorted by the money change
  of one copy (so a few-cent card doesn't top the list by percentage).
- **Export** — collection CSV in Moxfield, Archidekt or ManaBox format; for-sale CSV with asking prices, all
  three market prices and the CK buylist.
- **Import** — collection CSVs from Moxfield, ManaBox, Archidekt or Cardfall (columns matched by header;
  rows Scryfall cannot find are listed with line numbers).
- **Backup** — JSON backup/restore (merge or replace) of inventory, settings and calibration. The app asks
  the browser for persistent storage and nudges when there is no backup from the last 7 days. Everything is
  stored only on the device (IndexedDB + `localStorage`).

### 📱 App

- Installable PWA; a service worker caches the app and the OCR engine so the installed app opens and reads
  cards offline (Scryfall lookups and prices still need the network). The page is network-first, so new
  deploys arrive on the next load.
- Phone first: on a computer the start screen says so and shows a QR code of the page (can be skipped); in
  iPhone/iPad Safari it first explains *Add to Home Screen*, where the app runs full screen without browser bars.
- Respects *reduce motion*; no text selection / long-press menus outside form fields.

### 💵 Daily prices and price history

The Pages workflow runs daily (and on every deploy) and executes `scripts/fetch-prices.mjs` (pure parts in
`scripts/lib/mtgjson-prices.mjs`, about 45 s). It downloads MTGJSON `AllPricesToday`, `AllPrices` (90 days,
streamed), `csv/cardIdentifiers.csv` and `csv/cardPurchaseUrls.csv`, maps MTGJSON uuids to Scryfall ids and
publishes next to the app:

- `prices/v2/meta.json` and 16 shards `prices/v2/<first hex char>.json` (~0.9 MB each): per printing and
  finish the Cardmarket, TCGplayer and Card Kingdom retail prices, the Card Kingdom buylist, the TCGplayer
  price 7 days ago and the Card Kingdom page link.
- `prices/hist/<first 2 hex chars>.json` (256 files, ~390 KB each, ~60 KB gzipped): 90 days of daily prices
  per store and finish, in cents, delta-encoded (unchanged days are `0`).
- `prices/ck/` in the old format, for installed apps that have not updated yet.

The app loads only the shards it needs. **Settings → Advanced → Price data** shows the MTGJSON date of the
extract in use and when it was published; **Update now** loads the newest copy (past every cache) and
re-prices the whole inventory. If the sync fails, the deploy still goes out; the app then falls back
to Scryfall for Cardmarket and TCGplayer, and Card Kingdom and the history show `—`.

## 🛠️ Development

```bash
npm install
npm run dev            # http://localhost:5173 (the camera works on localhost)
HTTPS=1 npm run dev    # https://<your-lan-ip>:5173 for a phone on the same Wi-Fi (accept the self-signed cert)
npm test               # unit tests (Vitest, test/)
npm run test:e2e       # build + end-to-end tests (Playwright, e2e/)
npm run build          # → dist/
```

The end-to-end tests feed synthetic drop-stand videos (rendered in `e2e/scene.ts`) into Chromium's fake
camera and mock Scryfall, then run the real app: scanning and sounds, undo, empty zone, foil and jackpot,
name fallback and printing picker, manual and Auto calibration, inventory, backup/restore, CSV import,
offline mode, store links, price history and movers (price files mocked). `@playwright/test` is pinned to 1.63.0.

### 🚦 CI & deploy

- **CI** (`.github/workflows/ci.yml`) — unit + e2e tests on every branch push and pull request; when
  the price scripts change, they are also run against live MTGJSON data (sizes and samples in the log).
- **Deploy** (`.github/workflows/deploy.yml`) — on every push to `main`, daily (fresh prices)
  and on demand: unit tests, build, e2e tests (**a red run blocks the deploy**), price sync, then
  GitHub Pages. Pages must be enabled once under *Settings → Pages → Source: GitHub Actions*.
- **iOS** (`.github/workflows/ios.yml`) — when `ios/` changes: Swift core tests, app build + simulator tests
  and, on `main`, an ad hoc build for the install page `<site>/ios/` once the App Store Connect secrets exist
  (TestFlight upload paused; repository variable `IOS_TESTFLIGHT=true` turns it back on) (see [ios/README.md](ios/README.md)). The Deploy workflow runs again after each iOS run on
  `main` to put the newest ad hoc build on the page.
- **Vision replay** (`.github/workflows/vision-replay.yml`) — Tesseract vs Apple Vision on the replay fixtures in
  `tuning/` (see *Replay tool* below).
- **iOS screenshots** (`.github/workflows/ios-screenshots.yml`) — runs the iOS app with `-demo` on a simulator and
  keeps the screens as an artifact. **TestFlight status** (`.github/workflows/testflight-status.yml`) prints the
  state of the latest builds (states and counts only).
- **Release** (`.github/workflows/release.yml`) — on every push to `main`, creates the GitHub release and tag for
  the version in `package.json` (notes from [CHANGELOG.md](CHANGELOG.md)) if it does not exist yet. Run it
  manually with *backfill* to release the historical versions (GitHub releases start at 0.5.0; earlier
  versions are in the changelog only).

### 🔁 Replay tool (tuning on real scans)

`replay.html` (deployed at `…/cardfall/replay.html`) loads a debug export, re-runs OCR, parsing and foil
detection on the stored crops and scores them against each scan's final card (your corrections count as the
truth). It reports set/number/foil accuracy, how often it would ask "Foil?", and the ★ template *evidence*
of foil vs non-foil cards (> 0 star, < 0 bullet; ±0.5 decides, in between it asks). Headless:

```bash
npm run build
npm run replay -- path/to/cardfall-scans.json
```

**Tesseract vs Apple Vision.** `cardfall-replay` (in `ios/CardfallCore`, macOS) replays the same export the
way the iOS app reads it, with the same scoring and JSON report. The **Vision replay** workflow runs both
engines on every stripped export in [`tuning/`](tuning/README.md) and puts the results side by side in the
run summary (`scripts/replay-compare.mjs`).

### 🗺️ Code map

| Path | What |
|---|---|
| `src/main.ts` | App wiring: camera, motion → capture → recognition → review → inventory |
| `src/camera.ts`, `src/motion.ts` | Camera stream, frame grabbing, motion detector |
| `src/geometry.ts`, `src/imageproc.ts`, `src/cornerDetect.ts` | Homography, warping, quality metrics, Auto corner detection |
| `src/cardFinder.ts` | Free scan: finds the card under the tap and picks its title side |
| `src/ocr.ts`, `src/parse.ts`, `src/recognize.ts` | Tesseract, collector-line parser, recognition pipeline |
| `src/separator.ts`, `src/namecheck.ts` | Foil check (★ / • glyph templates), title vs card name check |
| `src/scryfall.ts`, `src/prices.ts` | Scryfall client, daily price extract + history, inventory price refresh |
| `src/inventory.ts`, `src/csv.ts`, `src/importer.ts`, `src/backup.ts` | Inventory model/store, CSV export/import, backup |
| `src/session.ts`, `src/sound.ts`, `src/store.ts` | Scan log + debug export, Web Audio sounds, settings/calibration storage |
| `src/ui/*` | Start screen, calibration, review, inventory (price chart, store marks), scan log, settings, effects |
| `src/replay.ts`, `replay.html`, `scripts/replay.mjs` | Replay tool |
| `scripts/replay-compare.mjs`, `scripts/strip-export.mjs`, `tuning/` | Tesseract vs Vision comparison, replay fixtures |
| `scripts/fetch-prices.mjs`, `scripts/lib/mtgjson-prices.mjs` | Daily prices and 90-day history from MTGJSON |
| `scripts/ios-install-page.mjs` | Ad hoc install page of the iOS app (`ios/` on the site) |
| `scripts/changelog.mjs`, `scripts/release.mjs` | Release notes from `CHANGELOG.md`, GitHub releases |
| `public/sw.js` | Service worker |
| `ios/` | Native iOS app: `CardfallCore` Swift package (logic ported from `src/`), SwiftUI app, XcodeGen spec |

## 🧪 Testing tips (drop stand)

1. Fix the phone in the holder, open the app, start the camera, put one card in the zone and press **Auto**
   in calibration (or tap the corners).
2. Turn on Settings → **Advanced**, then open *Details*: the blue crop must show the two collector lines (`0123 R` / `SET • EN`). Aim for
   *Read quality: Good*; if *Resolution* is yellow/red, try 4K in Settings → Advanced or the zoom slider.
3. Drop cards. Correct misreads in the review window; every scan is in the scan log (Settings → Advanced) — export the debug JSON and
   check it with the replay tool (or send it over, see [docs/needed-from-user.md](docs/needed-from-user.md)).

## 📚 Data sources

Card data and images: [Scryfall](https://scryfall.com) (API, rate-limited client-side). Prices (Cardmarket,
TCGplayer, Card Kingdom) and price history: [MTGJSON](https://mtgjson.com). Prices are daily, near-mint, for information only.
Cardfall is unofficial fan software, not affiliated with or endorsed by Wizards of the Coast, Scryfall,
MTGJSON, Cardmarket, TCGplayer or Card Kingdom. Magic: The Gathering and its card images are © Wizards of
the Coast.
