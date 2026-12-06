# Cardfall for iOS

The native iPhone app. It has the same features as the web app (the drop stand, motion capture, review,
inventory, prices, CSV, backups and sounds), and it adds the following:

- **Apple Vision text recognition.** This is the engine behind Live Text. It runs on the Neural Engine, reads
  the collector line in tens of milliseconds and gives a box for every word, which the ★ / • foil check uses.
- **A better camera.**
  - The camera is a multi-lens device that switches to the ultra-wide for close focus (macro).
  - The stream is 4K, and the luma plane goes straight into motion detection and OCR.
  - Stabilisation is off.
  - Focus and exposure are metered on the collector line and focus is locked once calibrated (the lens
    position is saved with the calibration).
  - The torch has a brightness control: tap the torch button to switch it on or off, hold it for a
    brightness panel (presets 25–100 %, drag to set; also in Settings → Camera). Lower brightness means less
    glare on foils and sleeves. The level is remembered.
  - The camera is off while Settings, the inventory or the scan log is open, and comes back (torch included)
    when they close.
- **Auto calibration** uses Vision's rectangle detector. The title side is chosen by reading the collector
  line both ways round. While you place the corners, the calibration screen shows what OCR reads, live.
- **Haptics** for the shutter, misses and jackpot cards.

Backups are the same JSON file as the web app's, so an inventory moves between the two apps.

## Layout

| Path | What |
| --- | --- |
| `CardfallCore/` | Swift package with the pure logic, ported one-to-one from `src/` (parsing, geometry, image processing, motion, foil check, recognition flow, inventory, CSV, backup, Scryfall client, daily prices + history, sound synthesis). Unit tests in `Tests/`. |
| `CardfallCore/Sources/CardfallVision/` | Apple Vision text recognition and the collector OCR passes, shared by the app and the replay tool (iOS + macOS). |
| `CardfallCore/Sources/cardfall-replay/` | macOS command-line replay of a debug export with Vision (see below). |
| `Cardfall/` | The app: camera (`Camera/`), frame processing and Vision (`Scan/`), sounds (`Audio/`), state (`App/`), SwiftUI screens (`UI/`). |
| `CardfallTests/` | Simulator tests: Vision OCR on rendered collector lines. |
| `project.yml` | [XcodeGen](https://github.com/yonaskolb/XcodeGen) spec. The `.xcodeproj` is generated, not committed. |

## Build and run (needs a Mac with Xcode 27)

```sh
brew install xcodegen
cd ios && xcodegen generate && open Cardfall.xcodeproj
```

To run the app on your own phone from Xcode:

1. Choose your team under *Signing & Capabilities*.
2. Change the bundle id if `app.cardfall.scanner` is taken.

### On your own iPhone without a paid developer account

A free Apple ID is enough to run the app on your own phone (iOS 18+):

1. Xcode → *Settings → Accounts → +*: add your Apple ID. This creates a *Personal Team*.
2. *Cardfall* target → *Signing & Capabilities*:
   - **Team:** your Personal Team.
   - **Bundle Identifier:** something of your own, e.g. `app.cardfall.scanner.dev`. Leave `app.cardfall.scanner`
     for the paid account's TestFlight builds.
3. Connect the phone with a cable and trust the Mac. Turn on *Settings → Privacy & Security → Developer Mode*
   on the phone; it restarts.
4. Pick the phone as the run destination and press **⌘R**. If the phone says the developer is not trusted:
   *Settings → General → VPN & Device Management* → your Apple ID → *Trust*.

Limits of a free account:

- The app stops opening after **7 days**. Run it from Xcode again; the inventory is kept.
- At most 3 such apps can be on the phone at a time.
- `xcodegen generate` resets the team and bundle id: set them again after regenerating.

`swift test --package-path ios/CardfallCore` runs the core tests on macOS without a simulator.

## Vision replay (Tesseract vs Vision on real scans)

`cardfall-replay` re-reads the collector crops of a debug export (web or iOS) exactly the way the app does:
the gray and binary passes, the ★ / • shape check and the merge. It scores each scan against the scan's final card,
with the same rules and JSON report as the web replay (`scripts/replay.mjs`):

```sh
swift run -c release --package-path ios/CardfallCore cardfall-replay export.json --json vision.json
```

No Mac needed: the **Vision replay** workflow runs both engines on every file in [`tuning/`](../tuning/README.md)
and shows the comparison in the run summary. Real exports go there stripped (`scripts/strip-export.mjs`).

## Screenshots (no Mac needed)

Launched with `-demo`, the app needs no camera. It shows a still picture of a real card (from Scryfall) on a
table and walks through its screens with real Scryfall cards (`Cardfall/App/Demo.swift`). The
**iOS screenshots** workflow runs this on an iPhone simulator and saves each screen as a PNG
(artifact `ios-screenshots`).

## CI and TestFlight (no Mac needed)

The `iOS` workflow (`.github/workflows/ios.yml`) has three jobs:

1. **Core package tests:** `swift test` on macOS.
2. **App build + simulator tests:** generates the project, then builds and tests it on an iPhone simulator.
3. **Ad hoc build** (and TestFlight upload): runs on `main` only, after both jobs above pass.
   - **TestFlight is paused** (installs failed on Apple's side, see `docs/needed-from-user.md`): the upload step
     runs only when the repository **variable** `IOS_TESTFLIGHT` is `true`. The ad hoc build always runs.
   - The build is archived with automatic (cloud) signing.
   - **Version** is `package.json`'s version. **Build** is `<run number>.<attempt>`.
   - The job is skipped (with a notice) until these repository secrets exist:

| Secret | What |
| --- | --- |
| `APPSTORE_KEY_ID` | Key ID of an App Store Connect API key. |
| `APPSTORE_ISSUER_ID` | Issuer ID shown above the keys list. |
| `APPSTORE_PRIVATE_KEY` | Full contents of the downloaded `AuthKey_<KEYID>.p8` file, including the BEGIN/END lines. |
| `APPLE_TEAM_ID` | The 10-character Team ID (Apple Developer → Membership). |

The bundle id defaults to `app.cardfall.scanner`. To use another one, set the repository **variable**
`IOS_BUNDLE_ID`.

### One-time setup in Apple's portals

1. **Create the API key.** In App Store Connect → Users and Access → Integrations → App Store Connect API,
   create a **Team key** with the **Admin** role. Admin is needed so the workflow can create the distribution
   certificate and provisioning profile itself. Download the `.p8` file; it can only be downloaded once.
2. **Register the bundle id.** In Apple Developer → Certificates, IDs & Profiles → Identifiers, add an App ID
   with the bundle id. No extra capabilities are needed.
3. **Create the app record.** In App Store Connect → Apps → **+**, add a new app with platform iOS, the bundle
   id from step 2 and any free name (e.g. "Cardfall Scanner" if "Cardfall" is taken).
4. **Add the four secrets.** In GitHub → Settings → Secrets and variables → Actions, add the four secrets
   listed above.
5. **Install from TestFlight.** After the next push to `main` that touches `ios/`, the build appears in App
   Store Connect → TestFlight after processing (around 10–30 minutes). Add yourself as an internal tester and
   install it with the TestFlight app.

## Ad hoc install page (no TestFlight)

The same job exports an **ad hoc** build (the way the app is installed for now): signed for the iPhones registered in the
developer account, installed straight from a web page. No TestFlight, no review, no 90-day limit (the ad hoc
profile lasts a year).

- **Page:** `<site>/ios/` on GitHub Pages (e.g. `https://<user>.github.io/cardfall/ios/`). Open it in Safari on
  the iPhone and tap **Install**. A newer build installs over the old one and keeps the inventory.
- **How it gets there:** the iOS workflow uploads the artifact `ios-adhoc` (`Cardfall.ipa` + `info.json`);
  when that run finishes, the Deploy workflow fetches the newest one and writes `ios/manifest.plist` and
  `ios/index.html` with `scripts/ios-install-page.mjs`. Artifacts expire after 90 days without a new iOS build.
- **Devices:** register each iPhone once in Apple Developer → Certificates, IDs & Profiles → **Devices** → **+**
  (platform iOS, any name, the UDID). Up to 100 iPhones a year. The UDID never goes into this repository.
  A newly registered device needs a new build (push to `main`, or Actions → iOS → Run workflow).
  Find the UDID with the phone on a cable: Finder on a Mac, or the Apple Devices app on Windows (click the
  serial number until the UDID shows).
- The ipa on the page is public, but it installs only on registered devices.
