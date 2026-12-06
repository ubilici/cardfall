# Changelog

All notable changes to Cardfall. Versioning follows [Semantic Versioning](https://semver.org/); until 1.0,
**minor** versions add features and **patch** versions fix bugs or tune behaviour.
Versions before 0.5.1 were assigned retroactively from the commit history; GitHub releases start at 0.5.0.

## [0.20.0] — 2026-12-06

### Added
- **Settings → Price sources** (web and iOS): one switch per store — Cardmarket, TCGplayer, Card Kingdom (all on
  by default; the last one that is on cannot be switched off). A store that is off is left out of the review, the
  counter, the inventory totals, the card sheet, Top 10, the price history and the for-sale CSV, and is not used
  for the price sound or the list's headline price. Movers and the 7-day change (TCGplayer numbers) show only while
  TCGplayer is on. The choice travels with backups.

### Changed
- The headline price (list rows, price sort, price sound) falls back to Card Kingdom when a printing has no
  TCGplayer or Cardmarket price, instead of showing none.
- iOS Settings → Price data: the "Last update" row is gone (MTGJSON date, published time and printings stay).
- README: price sources, code map (card finder, foil and name checks, install page and release scripts) and the
  iOS screenshots / TestFlight status / Vision replay workflows.
- `.gitignore`: signing keys, provisioning profiles, `.env` files and raw debug exports are never committed.

## [0.19.0] — 2026-12-06

### Added
- iOS: **Import CSV…** and **Restore backup…** say why they failed, in an alert instead of a toast hidden behind
  the inventory: the file could not be opened or read; it is a backup picked under Import (or a CSV under
  Restore), with the right menu entry named; the backup is broken (with where, e.g. `inventory[3].copies`); the
  CSV has no Name / Scryfall ID column; Scryfall could not be reached; no row matched a card.
- iOS: a successful import or restore shows a short green check mark with what happened ("Imported 12 cards",
  "Backup restored · 240 cards in the inventory"), with a success haptic. An import that skipped some rows still
  opens the list of those rows.

## [0.18.2] — 2026-12-06

### Fixed
- iOS calibration: a tapped corner landed above the finger, and a placed corner could only be grabbed by
  touching below it. Touches were measured from below the status bar while the points are drawn from the top
  of the screen; both now use the same coordinates (also for the Free scan tap). Corners can be grabbed from a
  little further away (44 pt).

### Changed
- iOS inventory **⋯** menu: the export entries fit on one line ("Export CSV" section: Moxfield…, Archidekt…,
  ManaBox…, For-sale list…).
- iOS: store names in full: the card sheet's price rows say Cardmarket / TCGplayer / Card Kingdom instead of
  CM / TCG / CK, and the inventory shows "Card Kingdom buylist".
- iOS Settings → Price data: **Update now** shows "Updating…" with a small spinner on the button for at least
  two seconds, so a fast update still reads as one.

## [0.18.1] — 2026-12-06

### Changed
- iOS calibration corner guide: a plain card outline with a pink band on the title side (= top), without the
  drawing of art, text box and collector line.

## [0.18.0] — 2026-12-06

### Changed
- iOS calibration: instead of "Tap the card's top-right corner", a small Magic card drawing (title bar = top,
  art, text box, collector line) shows which corner to tap: placed corners and the path between them in green,
  the next corner pulsing yellow with a dashed line to it, the rest grey; the outline closes when all four are
  placed. The panel keeps only the step ("2/4"); VoiceOver still reads the full instruction.

## [0.17.1] — 2026-12-06

### Fixed
- iOS: **Restore backup** did nothing useful: the file picker forgot that it was opened for a backup and read
  the file as a CSV. A test now runs the whole restore path (back up → file → read → replace / merge).
- iOS Free scan: a tap picks the card under the finger. When no card contained the tap, the biggest card
  elsewhere was scanned (often the one above or below); now a tap just off a border still counts, a tap
  beside every card scans nothing, and a second look around the tap finds the card when many are in view.

### Changed
- iOS inventory **⋯** menu: Import first, then Export, Prices and Backup; one label style ("Import CSV…",
  "Export Moxfield CSV…", "Refresh prices", "Restore backup…"). The Prices section shows the date of the last
  price update like Backup does.
- iOS inventory: the All / Keep / For sale tabs are hidden for now; the list and totals cover every copy.
- iOS Settings: Mox at the end is 25 % smaller.

## [0.17.0] — 2026-12-06

### Added
- **iOS install page without TestFlight** (`<site>/ios/`): every iOS build on `main` is also exported as an
  ad hoc build for the iPhones registered in the developer account, and the site gets a page that installs it
  from Safari. The TestFlight status workflow also reports how many devices are registered.

## [0.16.1] — 2026-12-06

### Changed
- iOS: TestFlight builds are made with Xcode 27 (iOS 27 SDK); the tests still run on the macOS 26 image.
- New **TestFlight status** workflow (Actions → TestFlight status → Run workflow): prints the state of the latest
  builds, the beta groups and the app's availability, so an install that TestFlight refuses can be diagnosed.

## [0.16.0] — 2026-12-06

### Added
- **iOS torch brightness:** hold the torch button for a brightness panel (drag the tall slider or pick 25, 50,
  75 or 100 %); a ring on the button shows the level while it is on. Also in Settings → Camera. The level is
  remembered, and the torch comes back on after the camera was off.
- **Price data** in Settings → Advanced (web and iOS): the MTGJSON date of the prices in use, when Cardfall
  published them and how many printings they cover. **Update now** loads the newest daily extract, past every
  cache, and re-prices the whole inventory.
- Mox, the mascot, in holographic foil above "Developed by" at the end of Settings (web and iOS).

### Changed
- iOS: the camera is off while Settings, the inventory or the scan log is open; it starts again when they
  close.
- Settings: the four sound previews (Coin, Cash, Jackpot, No price) are equal tiles that fit one row; "Jackpot"
  no longer wraps.
- iOS look: settings sections with icons, segmented scan-mode switch, values next to the sliders; glass
  (blurred) status pill, buttons, counter and toasts over the camera; "Scan now" has an icon.

### Fixed
- **Tokens** were matched to the card with the same number in the parent set (Shark token `T 0006 FRC` →
  Teferi's Reproach). A collector line with rarity `T` now asks the set's token set first (`TFRC #6`), and
  when the title names the token of that number, the token replaces the match.
- **Cardmarket Go ↗ links** opened Cardmarket's "Sorry, you have been blocked" page. Its firewall rejects the
  tracking parameters in Scryfall's purchase links (`referrer`, `utm_*`) and quotes in search text
  (`Teferi's`). Links now keep only the product id or plain search words — also for copies already in the
  inventory (web and iOS).
- Name check: a short title read ("Shark") counted as a match for any longer name. Now it is searched for in
  the name like any other read, so a different card's short name is a mismatch.

## [0.15.1] — 2026-12-05

### Fixed
- The review window and newly added copies now use the daily MTGJSON prices for Cardmarket and TCGplayer too
  (Scryfall only until they load, or when a printing is missing), so the review, the inventory and the price
  history show the same numbers. Before, Cardmarket could differ (for example 6.40 € in the review and
  6.63 € in the inventory).
- iOS price history: the last date under the chart is no longer cut off.

## [0.15.0] — 2026-12-05

### Added
- **Go ↗ links** in the review window: each store row (Cardmarket, TCGplayer, Card Kingdom) opens the card's
  own page on that store, same printing and finish. Store names are shown as short marks (**CM**, **TCG**,
  **CK**) in colours close to each store's own. The same rows, with links, are in the inventory card sheet.
- **Price history** in the card sheet: the last 7, 30 or 90 days of one store at a time, with the current
  price, its change over the range, low and high. Touch and drag the chart to read the price of a day.
- **Movers** in the inventory: the cards whose TCGplayer price went up or down most in 7 days, sorted by the
  money change of one copy. Under the totals, the collection's 7-day change on TCGplayer.
- Web and iOS.

### Changed
- Cardmarket, TCGplayer and Card Kingdom prices all come from the daily MTGJSON extract
  (`scripts/fetch-prices.mjs`, replaces `fetch-ck-prices.mjs`); Scryfall only fills in what the extract lacks.
  The deploy now also publishes 90 days of price history (`prices/v2/`, `prices/hist/`). The old
  `prices/ck/` files are still published for installed apps that have not updated yet.
- The review window no longer shows the Card Kingdom buylist ("buys $x"); it is in the inventory totals and
  the card sheet.

## [0.14.1] — 2026-12-05

### Fixed
- iOS review window: set, number and rarity stay on one line; the FOIL and method badges move below them when
  they don't fit beside. The Card Kingdom buylist price gets its own line under the retail price, so it is no
  longer cut off or wrapped.

## [0.14.0] — 2026-12-05

### Added
- **Tesseract vs Apple Vision comparison** on the same scans:
  - `cardfall-replay` (macOS command-line tool in `ios/CardfallCore`) replays a debug export (web or iOS) the
    way the iOS app reads it. It uses the same scoring and JSON report as the web replay.
  - The **Vision replay** workflow runs both engines on every stripped export in `tuning/` and shows the
    results side by side in the run summary (`scripts/replay-compare.mjs`).
  - `scripts/strip-export.mjs` keeps only the collector crops and the final cards of an export.
  - `tuning/synthetic.json` has 17 rendered collector lines (blur, noise, low contrast, glare, tilt). On this
    set, Vision reads 16/16 and Tesseract 15/16 (it reads one set code wrong).
- **iOS demo mode and screenshots:** with the `-demo` launch argument, the app shows a still picture of a real
  card instead of the camera. It then walks through its screens with real Scryfall cards. The
  **iOS screenshots** workflow runs this on an iPhone simulator and saves a screenshot of each screen.

### Changed
- The **Foil?** question in the review is answered with **Yes** / **No** (was *Foil* / *Non-foil*), web and iOS.
- iOS: Vision text recognition and the collector OCR passes moved into a `CardfallVision` library in the Swift
  package, shared by the app and the replay tool.

### Fixed
- iOS: button labels and the counter's price totals no longer wrap onto
  a second line (found in the first simulator screenshots).

## [0.13.1] — 2026-12-05

### Changed
- **New app icon:** Mox, a sleepy winged cat-dragon, in holographic foil on a dark background, for the iOS app and
  the web app (Home Screen, favicon). Android gets a separate maskable icon so the mark is never cropped. The
  README shows the foil mark without a background. Sources, transparent foil and black marks, and two
  alternative icons (black on light, white on dark) are in `assets/icon/`; Mox's character sheet and design
  rules are in `assets/mox/`.

## [0.13.0] — 2026-12-05

### Added
- **Scan mode** setting (web and iOS) with two modes:
  - **Card drop**: the drop-stand flow, unchanged. It is the default.
  - **Free scan**: no stand and no calibration. Tap a card on the screen and the app finds its outline in
    that frame. It picks the title side by reading the collector line both ways round, then reads the card
    with the usual review, sounds and inventory. *Scan now* works without a tap. The calibrate button and the
    zone overlay are hidden in this mode, and the found card is outlined briefly.
  - On iOS the tap also focuses there, and the card under the finger wins over others in view.
  - The choice is saved with the settings and travels in backups.

### Changed
- Web: card finding and the title-side check moved from the calibration screen into a shared module, used by
  Auto calibration and Free scan.

## [0.12.0] — 2026-12-05

### Added
- **Native iOS app** (`ios/`, iOS 18+). It has the web app's features: drop-stand calibration with **Auto**,
  motion capture with frame averaging, review with the *Is this …?* and *Foil?* questions, printing picker,
  inventory with totals, Top 10, CSV export/import and backups (same file format as the web app), price
  sounds, scan log and debug export.
  - **Apple Vision** text recognition (the Live Text engine) instead of Tesseract, with a box for every word
    for the ★ / • foil check.
  - **Camera:** multi-lens device with automatic macro switching, 4K luma straight into motion detection and
    OCR, and stabilisation off. Focus and exposure are metered on the collector line, and focus is locked
    after calibration. Torch is supported.
  - **Calibration** shows what OCR reads, live, while you place the corners, with a magnifier while dragging.
    Auto uses Vision's rectangle detector.
  - **Haptics** on capture, misses and jackpot cards.
  - The logic is a Swift package (`CardfallCore`) ported one-to-one from the web app, with unit tests.
  - GitHub Actions builds the app and tests it on a simulator, and uploads `main` to TestFlight once the App
    Store Connect secrets exist.

## [0.11.0] — 2026-12-04

### Added
- **Name check:** after a card is found by set code + collector number, the title is read as well (started while
  Scryfall answers) and compared with the card's name. When it clearly names another card (a misread number or
  set code), the review asks **Is this …?** before adding — *Yes*, the card the title names in the same set (when
  Scryfall finds it), or *Edit* — and waits, capture paused. Non-English prints and unclear titles are not
  checked. The scan log records the comparison.

## [0.10.0] — 2026-12-04

### Added
- **Foil?** question in the review window: when ★ vs • can't be told apart (blur, a tiny glyph, nothing measurable
  between set code and language) and the printing exists both as foil and non-foil, the review asks with one-tap
  *Foil* / *Non-foil* buttons and waits (capture paused) instead of silently saving a non-foil. Also after
  picking a printing. The scan log records that it asked.

### Changed
- Foil detection matches the separator glyph against rendered ★ and • templates (several sizes, blurs and
  sub-pixel shifts, normalised cross-correlation) instead of fill / top-width ratios, which mistook blurred
  stars for bullets.
- The collector crop is averaged over 4 video frames at capture (stops early if anything moves): less noise on the
  tiny glyph.
- The separator is also measured when OCR glues it to the set code or language (`DOM*EN`, `DOM*`, `*EN`) or reads
  it as a lone letter (`DOM o EN`). When one OCR pass matched the card but the glyph was unclear, the second pass
  is run for the foil read only; passes that disagree count as unclear.
- Replay tool: reports how often it would ask and the ★ evidence per card instead of the old star score.

## [0.9.1] — 2026-12-04

### Changed
- Calibration zoom: **−** and **+** buttons (0.1× steps, hold to repeat) on both sides of the value instead of a
  slider.
- Zoom defaults to 1.0× until a calibration saves another value; the camera is set to it on every start
  (multi-lens phone cameras may otherwise open at another zoom).

### Fixed
- The scanner screen no longer shows through the calibration sheet behind a disabled button.

## [0.9.0] — 2026-12-03

### Added
- Inventory sort: recently / oldest added, price high / low, release date newest / oldest, name. The choice is
  remembered. Release dates are stored for new scans and filled in for existing cards on the next price refresh.
- Zoom slider in the calibration sheet, right of the quality label, always in the same place (greyed out when the
  camera has no zoom); the corners move with the picture.

### Changed
- Tapping anywhere on the camera picture pauses / resumes automatic capture. The pause sign is a big, faint
  pause symbol without text; resuming flashes a play symbol that fades out.
- The calibrate button is lit (like the torch) while calibrating.
- Calibration sheet: no Flip 180° (Reset and tap the corners instead); the bottom row is always
  Cancel / Reset / Save.

### Removed
- Zoom and its preview in Settings (zoom lives in calibration now).
- Best camera, suspended for now (see docs/plan.md).

### Fixed
- After the app came back from the background the camera picture could shrink while the zone outline kept its
  size. The picture is now sized to the stage explicitly and refreshed when the app returns, the stage resizes
  or the stream changes resolution (the zone is rebuilt for a new resolution).

## [0.8.0] — 2026-12-02

### Added
- Tap the centre of the camera picture to pause automatic capture: the status shows *Paused* with a pause
  badge on the picture; tap again to resume. Opening a panel or the review window does not end the pause.
- Zoom in Settings → Camera (where the camera supports it) with a live preview. The calibrated zone is scaled
  with the zoom, so the scanner keeps working without recalibrating.
- **Best camera** in calibration: tries every back camera on the card in the zone, measures read quality
  (focus, contrast, glare, pixels per mm), switches to the best one and finds the corners with it.

### Changed
- Zoom in calibration (Details) moves the corners with the picture instead of asking to re-place them.

## [0.7.0] — 2026-12-02

### Added
- **Advanced** switch at the bottom of Settings (off by default). It reveals the scan log, resolution and
  motion-detection tuning, the OCR debug toggle and the build number.

### Changed
- Simpler screens while Advanced is off: no scan-log button in the top bar, no OCR debug info in the review
  window, no *Details* in calibration, and the top bar shows only quality problems in plain words
  (*Blurry*, *Too dark*, *Glare*, *Text too small*) instead of every measurement chip.

## [0.6.1] — 2026-12-02

### Fixed
- iPhone Home Screen app: no more gap under the bottom bar and no blur over the top bar. The translucent status
  bar style made iOS 26 lay the app out one status bar short and blur the top of the page; the app now starts
  below an opaque status bar that takes the top bar's colour. Icons added with the old setup show a
  *Re-add to Home Screen* screen (back up → remove → add again → restore) until they are replaced.
- Start screen, panels and overlays keep a solid colour at the top edge too (an e2e test checks the rule).

## [0.6.0] — 2026-12-02

### Added
- On a computer the start screen says Cardfall is a phone app and shows a QR code of the page to open it on the
  phone (*Continue on this computer anyway* skips it for good).
- In iPhone/iPad Safari the start screen first explains *Add to Home Screen* (full screen, no browser bars);
  *Continue in the browser* skips it. Not shown in the installed app.

### Changed
- Top-bar buttons use one set of matching line icons (torch, calibrate, scan log, settings) instead of emoji.
- Top and bottom bars are fixed to the screen edges with an opaque background, so iOS Safari tints its status
  bar area from them instead of blurring the content beneath.

## [0.5.3] — 2026-12-02

### Changed
- Generic naming: the ramp + phone holder is called a **drop stand** everywhere (app, docs, code); the planned
  modes are **Stand** and **Handheld**. No third-party product names.

## [0.5.2] — 2026-12-02

### Added
- Credit line ("Developed by ugurhan", linked to GitHub) with the version on the start screen and in Settings.

## [0.5.1] — 2026-12-02

### Fixed
- Camera stalled after closing the inventory (or another panel): the browser paused the covered video and
  motion detection stopped. The video is resumed (or the camera reopened) and the motion loop has a watchdog.
- Top and bottom bars are opaque; the camera picture sits between them instead of under a hazy gradient.
- Calibration *Details* no longer opens by itself after Auto or the fourth corner; shorter hint text.
- From the first real drop-stand session: the collector read region has more room at the top (calibrations on
  the old default migrate); the set code is found at the start of its line instead of from an artist-name
  look-alike; garbled language codes (`BN`, `85` for `EN`) are accepted; numbers after the set code are never the
  collector number; the foil separator is measured even when `EN` is misread; a stray digit on an empty zone is
  no longer taken for a card.

### Docs
- Everything committed is in English; README with badges and screenshots; changelog.

## [0.5.0] — 2026-12-02

### Added
- **Auto** corner detection in calibration (title side chosen by reading the collector line both ways) and
  **Flip 180°**.
- Card Kingdom **buylist** prices: "buys $x" in the review window and card sheet, CK buylist total per inventory
  tab, column in the for-sale CSV.
- End-to-end test suite (Playwright, synthetic camera feeds, mocked Scryfall) in CI; a red run blocks deploys.

## [0.4.0] — 2026-12-02

### Added
- JSON backup and restore (merge or replace), persistent-storage request, backup reminder.
- Collection CSV import (Moxfield, ManaBox, Archidekt, Cardfall).
- Top 10 most valuable cards per site.
- One-tap switch to The List (`plst`) printing in the review editor.
- Undo any scan from the scan log; note when Card Kingdom data is stale.
- Offline support (service worker, versioned OCR assets).
- Replay tool for debug exports (`replay.html`, `npm run replay`); debug exports include the device setup.

## [0.3.0] — 2026-12-02

### Added
- Snapshot effects (flash, shutter blades), card pop-in, animated holographic foil shimmer.
- Price sounds synthesised with Web Audio (coin / cash register / jackpot / blip), sound settings.
- Card flies into the inventory counter; count and per-site totals tick up.
- New app icon.

## [0.2.1] — 2026-12-02

### Fixed
- Non-foil cards were counted as foil: only a clearly star-shaped separator counts now; option to turn foil
  detection off; finish can be changed in the card sheet.
- No text selection or long-press menus outside form fields.

### Changed
- Minimal inventory screen (search, status tabs, list; exports in a menu).

## [0.2.0] — 2026-12-02

### Added
- Inventory with per-copy status (keep / for sale / in deck) and asking prices.
- Per-site totals in native currencies (Cardmarket EUR, TCGplayer USD, Card Kingdom USD), daily price refresh.
- Card Kingdom prices from MTGJSON, refreshed daily by the Pages workflow.
- CSV exports (Moxfield, Archidekt, ManaBox, for-sale list).

## [0.1.0] — 2026-12-02

### Added
- Calibration (tap corners), read-quality indicator, motion detection with automatic capture.
- Collector-line OCR (Tesseract, self-hosted), set code / number parser, Scryfall lookup, title fallback and
  printing picker, foil detection from the separator shape.
- Review window with edit panel, scan log with debug export, GitHub Pages deployment.
