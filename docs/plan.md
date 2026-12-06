# Plan and notes for later

Agreed work that is not done yet, and design notes. Claude checks this file before starting new work and removes
items once they ship (they then appear as features in the README).

Last updated: 2026-12-06

## Scan modes (first step shipped in 0.13.0)

- Decided by the user (2026-12-05): a **Settings → Scan mode** dropdown with **Card drop** (the drop-stand flow)
  and **Free scan** (tap a card on screen → the card is found and read). Shipped in both apps in 0.13.0.
- Possible later steps for Free scan (not agreed yet, ask before building):
  - A live card outline while aiming (find the card in every frame, not only on a tap).
  - Automatic capture once a card is found and the picture is sharp and steady (no tap).
  - Hand shake / blur: a sharpness threshold and "hold still" feedback; close focus.
  - A framing guide (card outline) and a torch suggestion.
  - The motion detector's "zone changed = new card" rule does not apply; instead "new card" = a different card
    was read, or the card left the frame and came back.
- Shared by both: recognition (OCR → Scryfall), the review window, sounds/animations, inventory, prices.

## Native iOS app (started 2026-12-05)

- Agreed with the user: native iPhone app in `ios/`, same repository, web app stays live. The two apps share the
  daily price files (`prices/v2`, `prices/hist`, served by Pages) and the backup format.
- Choices: **Apple Vision** OCR, **iOS 18+**, built in **GitHub Actions** (no Mac) and delivered via **TestFlight**
  (paid developer account).
- Logic lives in the `CardfallCore` Swift package as a one-to-one port of `src/`. When behaviour changes in the
  web app (parser, recognition flow, foil check, inventory), port the change to `ios/CardfallCore` too, with
  its test.
- Next on iOS: the first TestFlight build (needs the secrets, see needed-from-user), then real-card tuning
  of the Vision path. The thresholds were tuned for Tesseract output and may need adjusting.
- **Vision vs Tesseract:** compare them with the Vision replay workflow on stripped exports in `tuning/`
  (`cardfall-replay` + `scripts/replay-compare.mjs`). Real exports go there only with the user's OK (public
  repository); until then only `tuning/synthetic.json` is there. Exports the user sends can also be compared
  by pushing them to a work branch only, then removing them again.
- **Screenshots:** the iOS screenshots workflow runs the app with `-demo` on a simulator. Artifacts can't be
  downloaded from Claude's sessions; the JPEGs are also in the job log, between `=====BEGIN/END name.jpg=====`.
- Free scan on iOS uses Vision's rectangle detector (as Auto calibration does); it could also track the card in
  every frame for a live outline (see Scan modes).

## Roadmap (spec §6) — order waits for the user's decision

- Currency converter (live rate) to TRY / EUR
- Condition-based price multipliers
- Custom user sounds
- Trade list
- (Done: Card Kingdom buylist prices)
- (Done in 0.15.0: price history and "biggest movers")

## Prices (0.15.0, agreed 2026-12-05)

- All three stores come from the daily MTGJSON extract (`scripts/fetch-prices.mjs`); Scryfall only fills gaps.
- Store labels are **design C**: short marks CM / TCG / CK in colours close to each store's own. Official logos
  are not used (they would need the stores' brand kits).
- The review shows **Go ↗** links (the card's own page on each store) instead of "buys $x"; the CK buylist
  stays in the inventory totals and the card sheet.
- Movers and the collection's 7-day change use **TCGplayer** (USD).
- **Price sources** (0.20.0, asked by the user 2026-12-06): Settings switches per store. Off = hidden everywhere
  and not used for the sound or the headline price; the data is still fetched and kept (one shared extract).
- History: 90 days, one store at a time; 7/30/90-day ranges. Longer history would need more Pages space
  (~96 MB now for 90 days) or a different store.

## Deferred by the user

- **Best camera** check (calibration): suspended by the user on 2026-12-03. It opened every back camera,
  scored the collector line's read quality and switched to the best. The scoring lives on in
  `src/cameraCheck.ts` (unit-tested); the button, the camera switching and its e2e test are in commit
  `1ef1dde` (v0.8.0) — restore them from there when it comes back.

- Inventory filters for colour / set / rarity / price range (the logic is still in `src/inventory.ts` → `matches()`).
