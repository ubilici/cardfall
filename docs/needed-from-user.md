# What we need from you

Things Claude needs from the project owner to move Cardfall forward. Tick finished items or just say "sent X";
Claude keeps this list up to date. Send everything as a **file attachment** in the chat.
This repository is public: no personal data goes into this file.

Last updated: 2026-12-05

---

## A. iOS app: App Store Connect setup (needed for the first TestFlight build)

**Status:** Apple Developer Program enrollment submitted on 2026-12-05, waiting for Apple's approval. The
steps below can start once the membership is active.

The native iOS app (`ios/`) is built by GitHub Actions and uploaded to TestFlight. That needs four repository
secrets and two one-time steps in Apple's portals. Full steps: [ios/README.md](../ios/README.md) →
"One-time setup in Apple's portals".

- [ ] **API key:** App Store Connect → Users and Access → Integrations → App Store Connect API → **Team key**
  with the **Admin** role (needed so the build can create its own signing certificate).
  Download the `.p8` file; it can only be downloaded once.
- [ ] **Bundle id:** Apple Developer → Identifiers → new App ID `app.cardfall.scanner`. If you want another id,
  tell Claude or set the repository variable `IOS_BUNDLE_ID`.
- [ ] **App record:** App Store Connect → Apps → **+** → New App (iOS, that bundle id, a free name, e.g.
  "Cardfall Scanner" if "Cardfall" is taken).
- [ ] **GitHub secrets** (repository → Settings → Secrets and variables → Actions → New repository secret):
  - `APPSTORE_KEY_ID`: the key's ID.
  - `APPSTORE_ISSUER_ID`: the Issuer ID shown above the keys list.
  - `APPSTORE_PRIVATE_KEY`: the whole `.p8` file content, including the BEGIN/END lines.
  - `APPLE_TEAM_ID`: Apple Developer → Membership → Team ID (10 characters).
- **Format:** the secrets go into GitHub yourself; **never paste them in the chat** (the repository is public).
  Then just say "secrets are in".
- **After that:** the next build on `main` appears in TestFlight in about 10–30 minutes. Add yourself as an
  internal tester and install the app with the TestFlight app. Feedback on the iOS app works like the web
  app's: the same debug export (Settings → Advanced → Scan log → Export) and the same observations list (§4).

## 0. Re-add the app to the Home Screen (once, since 0.6.1)

- [ ] **What:** remove the old Cardfall icon and add it again, so iOS stops leaving a gap at the bottom and
  blurring the top bar. The app shows these steps itself while the old icon is in use.
- **How:**
  1. **Back up first:** inventory → **⋯** → **Download backup** (removing the icon also removes its saved cards).
  2. Remove Cardfall from the Home Screen.
  3. Open the site in Safari → Share (iOS 26: **⋯** → Share) → **Add to Home Screen**.
  4. In the new app: inventory → **⋯** → **Restore…** with the backup file.
- **Then:** send a screenshot of the scanner screen so the full-screen layout can be confirmed.

## 1. Debug export (most important)

- [ ] **What:** Settings → turn on **Advanced** → **Open scan log** → **Export debug JSON** (`cardfall-scans-<date>.json`).
- **Format:** the JSON exactly as the app downloads it, **unmodified**. It can be a few MB (it contains crops).
- **How:**
  1. Put the phone in the drop stand, calibrate (frame icon, Auto or tap the corners), check the quality indicator.
  2. Scan **30–50 cards**, as mixed as possible:
     - at least **10 foils** and **10 non-foils** (the foil threshold is tuned with these),
     - a few **old-frame** cards (pre-2015, no set code printed),
     - different sets; **The List**, **promo**, **Secret Lair** and white-bordered cards if you have them.
  3. **Correct every misread** in the review window and press Done — your corrections are the ground truth.
     Make sure foil / non-foil is right; fix it if not. When the app asks **Foil?**, answer it correctly —
     those answers show how often it is unsure.
  4. **Don't delete** bad captures (empty zone, a hand, …) — they are data too.
  5. Scan log → Export debug JSON.
- **Why:** read regions, the foil (★) evidence threshold, quality thresholds and empty-zone detection were tuned on
  synthetic cards; they need measuring on real ones (with the `replay.html` tool).
- **Privacy:** it contains only crops of the card area, a small photo of the card zone, browser info, camera
  name/resolution and app settings. No location, names or account data. Anything else in the camera view
  (a hand, the table) can show up in the small photo.
- If you try several resolutions (1080p / 4K), export **each separately**; the resolution is recorded inside.
- **Can a stripped copy go into the public repository?** The comparison of Tesseract (web) and Apple Vision (iOS)
  runs in GitHub Actions on files in `tuning/`. A stripped copy keeps only the small collector-line crops
  (`0123 R` / `SET • EN`) and the card you confirmed; no photos, device info or anything else. Answer "yes,
  keep them" (a growing regression set) or "no" (then only the numbers are reported).
- **Received so far:** one export with 4 scans (iPhone, 1080p), 2026-12-02. It led to fixes for a too-tight read
  region and set-code / language-code parsing. Still needed: a larger set **with foils**.

## 2. Calibration screenshot

- [ ] **What:** 1–2 screenshots of the calibration screen with **Details open** (needs Settings → **Advanced** on; blue/pink boxes, the OCR crop and
  the quality values visible).
- **Format:** PNG or JPG, a normal phone screenshot.
- **Why:** to see where the read regions land on a real card and how light/focus look.

## 3. Auto corner detection on real cards

- [ ] **What:** press **Auto** in calibration. Did the corners land on the card corners, and was the title side
  right (or did it need Reset and tapping the corners)?
- **Format:** a short answer ("worked" / "didn't"). If it didn't: a screenshot of the calibration screen
  **before** pressing Auto (card, background and lighting visible).
- **Why:** the algorithm was tested on synthetic cards; real backgrounds, light and card types differ.

## 3b. Free scan on real cards

- [ ] **What:** Settings → Scan mode → **Free scan**, then hold the phone over cards (on a table, in the hand)
  and tap them. Did it find the card and read it? How often did it say "No card found"?
- **Format:** a short answer; for misses, a screenshot of the camera view (card, background, light) and
  the debug export (Settings → Advanced → Scan log), which records these scans too.
- **Why:** card finding was tested on synthetic pictures; busy backgrounds, sleeves and glare differ.

## 4. Observations and problems

- [ ] **What:** anything you notice while testing: bugs, odd behaviour, slowness, confusing screens.
- **Format:** a short bullet list; for each item: **what you did → what you expected → what happened**. Add a
  screenshot or short screen recording if you can.
- Example: "Dropped a foil → expected foil → it said non-foil (Llanowar Elves, DOM)".

## 5. Sound and animation feedback

- [ ] **What:** price sounds (Settings → Sound → preview buttons), shutter, the card flying to the counter, the foil
  shimmer.
- **Format:** short text: what you like, what is annoying, anything too long/short/loud.

## 6. Archidekt (optional)

- [ ] **What:** (a) export from Cardfall in Archidekt format and import it into Archidekt, tell us the result;
  and/or (b) a collection CSV exported from Archidekt.
- **Format:** (a) short text, screenshot if there is an error; (b) the CSV file, unmodified.
- **Why:** Archidekt's column names could not be verified.

## 7. New app icon (optional)

- [x] **Delivered 2026-12-05:** Mox, the winged cat-dragon mark, in three versions (holographic foil on dark, black on
  light, white on dark). The foil version is the app icon for now; all three and the vector sources are in
  [assets/icon/](../assets/icon/).

## 8. Decisions

- [ ] **Filters:** should colour / set / rarity / price-range filters come back as a simple "Filter" page?
  (Currently off, at your request.)
- [ ] **Roadmap order** (spec §6): currency converter (TRY/EUR), price history and biggest movers,
  condition-based price multipliers, custom sounds, trade list. Which first? (Card Kingdom buylist is done.)
- [ ] **`Claude-Session:` line in commit messages:** keep it? (Not a credential — only you can open it; asking
  because the repository is public.)
- **Format:** a short answer is enough ("filters yes, currency converter first, keep the line").

---

### What you don't need to report

The debug export already contains: phone/browser info, camera name, resolution, zoom, torch state, your
settings, the read regions, the screen size and whether the app runs from the home screen.
