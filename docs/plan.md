# Plan and notes for later

Agreed work that is not done yet, and design notes. Claude checks this file before starting new work and removes
items once they ship (they then appear as features in the README).

Last updated: 2026-12-05

## Agreed: two scanning modes (later)

- The app will have **two separate modes**: **Stand mode** (phone fixed on a drop stand) and **Handheld mode**.
- The user picks the mode at startup and the app works accordingly. (Whether the choice is remembered and can
  be changed later: ask the user during design.)
- **Stand mode** = today's behaviour: phone fixed, one-time calibration (corners / Auto), fixed read
  regions, automatic capture by motion detection, cards stacking.
- **Handheld mode** — to think through during design:
  - The phone is in the hand and the card is somewhere else every time → no calibration; the card is **found
    automatically in every frame** (`src/cornerDetect.ts` can be the basis) and the read regions follow from its
    corners per frame.
  - Capture trigger: automatic once a card is found and the picture is sharp and steady, or a shutter button.
  - Hand shake / blur: a sharpness threshold and "hold still" feedback; close focus.
  - A framing guide (card outline) and a torch suggestion.
  - The motion detector's "zone changed = new card" rule does not apply; instead "new card" = a different card
    was read, or the card left the frame and came back.
- Shared by both: recognition (OCR → Scryfall), the review window, sounds/animations, inventory, prices.

## Native iOS app (started 2026-12-05)

- Agreed with the user: native iPhone app in `ios/`, same repository, web app stays live. The two apps share the
  Card Kingdom price shards (served by Pages) and the backup format.
- Choices: **Apple Vision** OCR, **iOS 18+**, built in **GitHub Actions** (no Mac) and delivered via **TestFlight**
  (paid developer account).
- Logic lives in the `CardfallCore` Swift package as a one-to-one port of `src/`. When behaviour changes in the
  web app (parser, recognition flow, foil check, inventory), port the change to `ios/CardfallCore` too, with
  its test.
- Next on iOS: the first TestFlight build (needs the secrets, see needed-from-user), then real-card tuning
  of the Vision path. The thresholds were tuned for Tesseract output and may need adjusting.
- Handheld mode fits iOS well: Vision's rectangle detector (already used for Auto calibration) can track the
  card in every frame.

## Roadmap (spec §6) — order waits for the user's decision

- Currency converter (live rate) to TRY / EUR
- Price history and "biggest movers"
- Condition-based price multipliers
- Custom user sounds
- Trade list
- (Done: Card Kingdom buylist prices)

## Deferred by the user

- **Best camera** check (calibration): suspended by the user on 2026-12-03. It opened every back camera,
  scored the collector line's read quality and switched to the best. The scoring lives on in
  `src/cameraCheck.ts` (unit-tested); the button, the camera switching and its e2e test are in commit
  `1ef1dde` (v0.8.0) — restore them from there when it comes back.

- Inventory filters for colour / set / rarity / price range (the logic is still in `src/inventory.ts` → `matches()`).
