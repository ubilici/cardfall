# Replay fixtures

Stripped debug exports used to compare the two OCR engines: the web app's Tesseract and the iOS app's Apple
Vision. The **Vision replay** workflow (`.github/workflows/vision-replay.yml`) replays every file here with
both engines whenever a fixture or the OCR code changes. The comparison is in the run summary.

A fixture keeps, for each scan, only the collector-line crop, the final card (set + number) and the finish.
Card photos, title crops, logs and device info are removed. The final card counts as the truth, so correct
every misread in the review window before exporting.

| File | What |
|---|---|
| `synthetic.json` | 17 rendered collector lines (blur, noise, low contrast, glare, tilt; 7 foil, 1 empty). Made by `scripts/make-synthetic-fixture.mjs`. |

Add a real export:

```bash
node scripts/strip-export.mjs cardfall-scans-<date>.json tuning/<name>.json
```

Locally:

```bash
npm run build && node scripts/replay.mjs tuning/<name>.json --json web.json             # Tesseract
swift run -c release --package-path ios/CardfallCore cardfall-replay tuning/<name>.json --json vision.json  # Vision (macOS)
node scripts/replay-compare.mjs web.json vision.json
```
