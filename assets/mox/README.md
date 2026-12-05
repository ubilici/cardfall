# Mox

Mox is Cardfall's mascot. Mox is a small, sleepy winged cat-dragon who curls up in their own spiky tail.
The app icon is Mox in the curled pose ([../icon/](../icon/)).

This folder is the reference for new drawings, animations or a 3D model. A 3D figurine (glTF + STL) and its
generator are in [`3d/`](3d/).

![Mox character sheet](character-sheet.jpg)

## Character sheet

[`character-sheet.jpg`](character-sheet.jpg) shows:

- **Turnaround:** front, 3/4, side (profile) and back view of the curled pose, with guide lines for the top of
  the head, shoulders, hip and ground.
- **Poses:** leaping, curled.
- **Expressions:** curious sleepy (eyes half open, slit pupils) and deep sleep (eyes closed).
- **Details:** horns and ears, small wings, spiky tail.

## Design rules

- **Silhouette first.** Mox is drawn as one solid shape. Limbs, wing, tail and face are separated by thin
  negative-space gaps, not by outlines. It must read at 32 px.
- **Head:** a round cat head. Two crescent horns curve inward toward each other between two pointed cat
  ears; the horns are taller than the ears.
- **Face:** crescent eyes (closed or half closed: Mox is always sleepy), a small nose, a soft smile line.
  No mouth opening, no teeth.
- **Body:** compact and rounded like a curled-up cat; front paws tucked in front, the hind leg a round
  haunch with a flat paw on the ground.
- **Wings:** small bat wings that rise from the shoulders; a smooth leading edge and a scalloped trailing
  edge. They stay small; they never cover the head.
- **Tail:** long and thick, ending in a ring that wraps around the body; the outer edge is a row of
  sawtooth spikes, the inner edge smooth. From the back, a row of spine plates runs from the head down the
  back.
- **Proportions:** follow the guide lines on the sheet. In the curled pose the wing reaches about the top of
  the head and the tail ring hangs below the ground line.

## Colour

- **Default:** solid black (`#111`) on light, or off-white (`#f5f5f2`) on dark.
- **Foil:** a diagonal holographic gradient, top-left to bottom-right: pink `#f27ac8` → violet `#a57cff`
  → sky blue `#5cbcff` → mint `#5fe8bd` → yellow `#fbe36e` → peach `#ffa877` → pink → periwinkle
  `#7f95ff`, with soft white sheen bands across it. See [`../icon/mark-foil.svg`](../icon/mark-foil.svg).
