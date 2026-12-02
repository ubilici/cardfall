# Cardfall — Product Spec (v1)

Cardfall is a mobile web app for rapidly scanning and inventorying Magic: The Gathering cards,
designed to be used with a **drop stand** (a ramp + phone holder, e.g. 3D-printed: cards are dropped
down the ramp, land flat in a fixed scanning zone and stack on top of each other; the phone sits
in a holder above the zone).

- UI language: English
- Card language: English (primary). Set-code recognition works for any language; name-OCR fallback is English-only in v1.
- Target: phone browser (installable PWA). Camera requires HTTPS (GitHub Pages / localhost is fine).

---

## 1. Scan flow

1. **One-time calibration**
   - With the phone in the drop stand's holder, the user marks the card's corners on the live camera view.
   - The app derives the region of interest (ROI) for the bottom-left collector info and the title line from the card corners.
   - Calibration is saved and reused. A "recalibrate" button is always available.
   - Show a **read-quality indicator** (sharpness/contrast/glare of the ROI) so the user can fix lighting.

2. **Motion detection**
   - Continuously diff low-res frames of the card zone.
   - Motion → a new card is landing. When the frame is stable for ~300 ms → capture a full-res frame.
   - Cards stack, so every drop is a new motion event; no user action needed.
   - **Motion detection is paused while the edit panel is open** (see step 5).

3. **Recognition** (in this order)
   1. OCR the bottom-left collector info: collector number, rarity letter, set code, language code.
      - `•` between set code and language = non-foil, `★` = foil → set foil flag.
      - Lookup: Scryfall `GET /cards/{set}/{collector_number}`.
   2. If that fails: OCR the title line → Scryfall `GET /cards/named?fuzzy=...`.
   3. If still ambiguous: show the candidate printings (Scryfall `/cards/search?q=!"name"&unique=prints`)
      as thumbnails; user taps the right one.

   Known edge cases:
   - Pre-Magic 2015 cards have no set code printed (only "123/350" or nothing) → name fallback.
   - Newer sets print the collector number without the total (e.g. `0123` instead of `123/280`).
   - The List cards show the *original* set code + a small planeswalker symbol (Scryfall set `plst`, numbers like `M19-123`).
   - Promos may have suffixes (`★`, `p`, `s`); Secret Lair (`SLD`) numbers can be unusual/high.
   - Secret Lair / special treatments can move or replace the title (alternate names) → prefer the set code path.
   - Foil glare and light text on busy art can hurt OCR → quality indicator + manual edit.

4. **Snapshot moment**
   - Short flash + shutter effect, then show the card's Scryfall image large on screen.
   - Foil → animated holographic shimmer overlay on the image.
   - Play a price sound (see §3).

5. **Review window (~1.5 s)**
   - A progress bar fills at the bottom.
   - **Tap anywhere → timer pauses** and an edit panel opens with: set code, collector number, foil toggle.
   - Changing any field re-fetches from Scryfall and updates image, prices and sound immediately.
   - "Done" closes the panel and continues.

6. **Fly to inventory**
   - The card shrinks and animates into the inventory counter (corner).
   - Counter and per-site totals tick up.
   - A small **Undo** button lets the user remove the last added card.

## 2. Inventory

- Each entry: Scryfall id, set code, collector number, name, finish (nonfoil/foil/etched), condition (NM/LP/MP/HP/DMG), quantity, date added.
- **Status is per copy**: `Keep`, `For sale`, `In deck` (e.g. 4 copies → 1 keep, 3 for sale).
- For-sale copies can have a user-set asking price **with its own currency** (EUR or USD).
- Search & filters: name, color, set, rarity, status, price range.
- Export: CSV (compatible with Moxfield / Archidekt / ManaBox import formats); separate "for sale" export.
- Storage: local (IndexedDB) in v1.

## 3. Prices

Show each marketplace **in its native currency. No currency conversion in v1.**

| Site | Currency | Source |
|---|---|---|
| Cardmarket (EU) | EUR | Scryfall `prices.eur` / `eur_foil` / `eur_etched` |
| TCGplayer (US) | USD | Scryfall `prices.usd` / `usd_foil` / `usd_etched` |
| Card Kingdom (US) | USD | MTGJSON price data (not in Scryfall) |

- Prices are **daily**, not real-time. Cache per card and refresh at most once per day.
- Prices are for Near Mint; v1 just displays them (condition multipliers are a later option).
- Card Kingdom: MTGJSON's daily price file is large. Suggested approach: a scheduled GitHub Action
  downloads it daily, extracts Card Kingdom retail prices keyed by Scryfall id, and publishes a small
  JSON next to the app (GitHub Pages). Map MTGJSON uuid → Scryfall id via MTGJSON identifiers.

**Totals / dashboard** (per site, in that site's currency — never summed across currencies):
- Total inventory value
- For sale total
- Keep total
- Top 10 most valuable cards

**Price sounds** — thresholds are applied to the number as-is, in either currency (no conversion):
- Use TCGplayer USD (foil price for foils). If missing, use Cardmarket EUR. If neither, play a neutral blip.
- `< 1` → small coin clink
- `1 – 10` → banknote / cash sound
- `> 10` → jackpot
- Sounds are synthesized with the Web Audio API (no external audio files).

## 4. Data source notes (Scryfall)

- Free API, no key. Respect their rate limit guidance (spread requests, ~10/s max) and check
  the current API docs for required headers.
- Use the card's `image_uris` (or `card_faces[].image_uris` for double-faced cards).
- Bulk data is available if offline lookup is ever needed.

## 5. Suggested stack (not mandatory)

- Vite + TypeScript, PWA
- OCR: Tesseract.js (crop ROI first; restrict character whitelist for the collector line)
- Storage: IndexedDB (e.g. Dexie)
- Hosting: GitHub Pages (HTTPS needed for camera)

## 6. Roadmap (after v1)

- Currency converter (live rate) to TRY / EUR
- Card Kingdom buylist prices
- Price history and "biggest movers"
- Condition-based price multipliers
- Custom user sounds
- Trade list
