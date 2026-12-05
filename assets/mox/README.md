# Mox

Mox is Cardfall's mascot. Mox is a small, sleepy winged cat-dragon who curls up with their tail around them.
The app icon is Mox in the curled pose ([../icon/](../icon/)), drawn by `scripts/icon.mjs`.

This folder is the reference for new drawings, animations or a 3D model. Since 0.13.2 Mox is drawn in a
simpler, cuter style (big round head, smooth tail with a heart-shaped tip). The character sheet below still
shows the first, more detailed style: use it for the poses and turnaround, and the design rules below for the
look.

![Mox character sheet](character-sheet.jpg)

## Character sheet

[`character-sheet.jpg`](character-sheet.jpg) shows:

- **Turnaround:** front, 3/4, side (profile) and back view of the curled pose, with guide lines for the top of
  the head, shoulders, hip and ground.
- **Poses:** leaping, curled.
- **Expressions:** curious sleepy (eyes half open, slit pupils) and deep sleep (eyes closed).
- **Details:** horns and ears, small wings, spiky tail.

## Design rules

- **Cute and simple.** Few parts, round shapes, no fine detail. Mox must read at 32 px.
- **Silhouette first.** Mox is drawn as one solid shape. Head, paws, body, wing and tail are separated by
  even negative-space gaps, not by outlines.
- **Head:** big and round (about half of the figure), a chibi cat head. Two short horns curve inward toward
  each other between two pointed cat ears; the horn tips reach a little higher than the ear tips.
- **Face:** two closed crescent eyes (Mox is always sleepy), a tiny triangle nose and a small `ω` smile.
  No mouth opening, no teeth, no whiskers.
- **Body:** a soft rounded loaf behind the head; two round front paws tucked in front; one arc marks the hind
  leg.
- **Wing:** one small bat wing rising from the back: a smooth leading edge, a pointed tip and a trailing edge
  with three round scallops. It never covers the head.
- **Tail:** smooth and tapering, it wraps around the bottom of the body and ends in a small heart-shaped
  arrow tip in front, below the paws. No spikes.

## Colour

- **Default:** solid black (`#111`) on light, or off-white (`#f5f5f2`) on dark.
- **Foil:** a diagonal holographic gradient, top-left to bottom-right: pink `#f27ac8` → violet `#a57cff`
  → sky blue `#5cbcff` → mint `#5fe8bd` → yellow `#fbe36e` → peach `#ffa877` → pink → periwinkle
  `#7f95ff`, with soft white sheen bands across it. See [`../icon/mark-foil.svg`](../icon/mark-foil.svg).
