# App icon

The Cardfall mark: **Mox**, the sleepy winged cat-dragon, curled up in their tail. Character reference:
[../mox/](../mox/).

| File | What |
| --- | --- |
| `mark.svg` / `.png` | Vector silhouette, black, transparent background. The master shape. |
| `mark-foil.svg` / `.png` | The same shape with the holographic foil gradient, transparent background. Used in the README. |
| `app-icon-foil.svg` / `.png` | **Current app icon.** Foil mark on a dark violet background. |
| `app-icon-foil-maskable.svg` / `.png` | Foil icon with a smaller mark, inside Android's 80 % safe circle. |
| `app-icon-light.svg` / `.png` | Alternative: black mark on an off-white background. |
| `app-icon-dark.svg` / `.png` | Alternative: white mark on a black background. |

The `app-icon-*` PNGs are 1024 × 1024, RGB (no transparency) and have square corners; iOS and Android mask them.

## Generated from `app-icon-foil.svg`

- `assets/icon-1024.png` and `ios/Cardfall/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png`
- `public/icon-512.png`, `public/icon-192.png`, `public/apple-touch-icon.png` (180), `public/favicon-32.png`
- `public/icon-maskable-512.png` from `app-icon-foil-maskable.svg`

To switch to another version, render it at each size, for example:

```sh
rsvg-convert -w 180 -h 180 assets/icon/app-icon-dark.svg -o public/apple-touch-icon.png
```

and flatten the result to RGB (the App Store rejects icons with an alpha channel).
