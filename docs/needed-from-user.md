# What we need from you

Things Claude needs from the project owner to move Cardfall forward. Tick finished items or just say "sent X";
Claude keeps this list up to date. Send everything as a **file attachment** in the chat.
This repository is public: no personal data goes into this file.

Last updated: 2026-12-06

---

## A. iOS app: App Store Connect setup and first TestFlight build

**Status:** the app is installed **ad hoc** from the site's `ios/` page (since 2026-12-06). **TestFlight is paused**
at the user's request: installs from it fail on Apple's side. Every push to `main` that touches `ios/` or the
version builds a new ad hoc version; the workflow can also be started by hand (Actions → iOS → Run workflow).
To use TestFlight again: set the repository variable `IOS_TESTFLIGHT` to `true` (Settings → Secrets and
variables → Actions → Variables).

- [x] **API key**, **bundle id**, **app record**, **GitHub secrets** (`APPSTORE_KEY_ID`, `APPSTORE_ISSUER_ID`,
  `APPSTORE_PRIVATE_KEY`, `APPLE_TEAM_ID`). Delivered 2026-12-05. Steps, for reference:
  [ios/README.md](../ios/README.md) → "One-time setup in Apple's portals".
- [x] **Set Pricing and Availability** (done 2026-12-06; found 2026-12-06: not set, and TestFlight then refuses to install with
  "The requested app is not available or doesn't exist"). App Store Connect → Apps → the app → **Pricing and
  Availability** (left menu, under *Monetization* / *General*): **Price:** choose a price (Free is fine) →
  **App Availability:** **Set Up Availability** → all countries or at least your own → **Save**. Nothing is
  published by this; the app still needs a review before it reaches the App Store.
- [x] **Register your iPhone for the ad hoc install page** (done 2026-12-06; the way around TestFlight).
  Apple Developer → Certificates, IDs & Profiles → **Devices** → **+** → Platform **iOS**, Device Name e.g.
  "iPhone", Device ID = the UDID you sent in chat → Continue → Register. Then tell Claude: it starts a new
  build, and the app installs from the site's **ios/** page (Safari → Install).
- [ ] *(optional, TestFlight paused)* **Open an Apple Developer support case** (2026-12-06). Every build is valid and in the internal group, the
  availability is set, yet TestFlight answers "The requested app is not available or doesn't exist". Apple's
  forums show the same on many accounts since autumn 2026 (often new ones); it was fixed only by Apple, through a
  support case. developer.apple.com/contact → **Distribution** → **TestFlight**; Claude drafted the text in chat.
  Before that, check App Store Connect → **Business** (Agreements) for anything pending.
- [ ] *(optional, TestFlight paused)* **Install the app from TestFlight and try it on your iPhone.**
  1. App Store Connect → Apps → the app → **TestFlight**. The build appears after Apple's processing
     (about 10–30 minutes). Export compliance is answered by the app itself (no non-exempt encryption).
  2. **Internal Testing** → **+** → create a group, add yourself (your App Store Connect user).
     Use the **Internal Testing** section: external groups need Apple's Beta App Review first.
     If TestFlight says "not available or doesn't exist", the build it offers is expired or still processing:
     pull to refresh in TestFlight and install the newest build. The **TestFlight status** workflow
     (Actions → TestFlight status → Run workflow) prints every build's state.
  3. On the iPhone: install **TestFlight** from the App Store, open the invitation e-mail (or TestFlight itself)
     and install Cardfall.
- **Feedback** on the iOS app works like the web app's: the same debug export (Settings → Advanced → Scan log →
  Export) and the same observations list (§4).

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
- **Received so far:**
  - 2026-12-02: 4 scans (web, iPhone, 1080p). Led to fixes for a too-tight read region and set-code /
    language-code parsing.
  - 2026-12-06: 22 scans from the iOS app (4K, drop stand): 18 matched by set + number, 12 of them foil, all
    right except a Shark token read as Teferi's Reproach (fixed in 0.16.0). 4 empty-zone captures.
  - Still useful: **old-frame** cards, **The List / promo / Secret Lair / white-bordered** cards and a few
    **non-English** prints — none were in the sets so far.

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
- [ ] **Ad hoc iOS build on the public site** (found in the review of 2026-12-06): `ios/Cardfall.ipa` on the site
  and the `ios-adhoc` workflow artifact (downloadable by anyone with a GitHub account, public repository) carry
  Apple's ad hoc provisioning profile and signing certificate. These hold the **UDIDs of the registered iPhones**,
  the **Team ID** and the **team name** (for an individual developer account, that is your legal name). Options:
  (a) keep it, (b) shorten the artifact retention and remove old artifacts, (c) stop publishing the ipa on the
  site once TestFlight works again. Which one?
- **Format:** a short answer is enough ("filters yes, currency converter first, keep the line, ipa: b").

---

### What you don't need to report

The debug export already contains: phone/browser info, camera name, resolution, zoom, torch state, your
settings, the read regions, the screen size and whether the app runs from the home screen.
