import { describe, expect, it } from 'vitest';
import { detectCard, flipQuad, orderQuad } from '../src/cornerDetect';
import { applyH, homographyFrom, type Point } from '../src/geometry';
import type { GrayImage } from '../src/imageproc';

/**
 * Renders a synthetic card (modern-frame-like regions) under a perspective onto a background.
 * Returns the image and the true corners TL, TR, BR, BL.
 */
function scene(o: { bg: number; border: number; noise?: number; corners: Point[]; w?: number; h?: number }): GrayImage {
  const w = o.w ?? 360,
    h = o.h ?? 640;
  const toCard = homographyFrom(o.corners, [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ])!;
  const data = new Uint8ClampedArray(w * h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * (o.noise ?? 0);
  const r = 0.045; // rounded corner radius (card fraction)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const { x: u, y: v } = applyH(toCard, x + 0.5, y + 0.5);
      let val = o.bg;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const cu = Math.min(u, 1 - u),
          cv = Math.min(v, 1 - v) * (88 / 63);
        const inCorner = cu < r && cv < r && Math.hypot(r - cu, r - cv) > r;
        if (!inCorner) {
          val = o.border;
          if (u > 0.05 && u < 0.95 && v > 0.04 && v < 0.9) {
            val = v < 0.1 ? 225 : v < 0.55 ? 70 + 80 * u : v < 0.6 ? 215 : 235; // title, art, type, text box
          }
        }
      }
      data[y * w + x] = val + rnd();
    }
  }
  return { w, h, data };
}

const close = (a: Point[], b: Point[], tol: number) => a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) < tol);

describe('detectCard', () => {
  const tilted = [
    { x: 70, y: 120 },
    { x: 300, y: 105 },
    { x: 320, y: 440 },
    { x: 80, y: 455 },
  ];

  it('finds a black-bordered card on a light table, corners within 2 px', () => {
    const d = detectCard(scene({ bg: 175, border: 15, noise: 12, corners: tilted }));
    expect(d).not.toBeNull();
    expect(close(d!.quad, tilted, 2)).toBe(true);
  });

  it('finds a white-bordered card on a dark table', () => {
    const d = detectCard(scene({ bg: 35, border: 240, noise: 10, corners: tilted }));
    expect(d).not.toBeNull();
    expect(close(d!.quad, tilted, 2)).toBe(true);
  });

  it('handles a card lying sideways (top = short edge)', () => {
    const sideways = [
      { x: 30, y: 400 },
      { x: 25, y: 200 },
      { x: 320, y: 195 },
      { x: 330, y: 410 },
    ];
    // card TL..BL in card order, rendered rotated 90°
    const d = detectCard(scene({ bg: 170, border: 20, noise: 8, corners: sideways }));
    expect(d).not.toBeNull();
    // orientation is ambiguous by 180°: accept either
    const ok = close(d!.quad, sideways, 4) || close(d!.quad, flipQuad(sideways), 4);
    expect(ok).toBe(true);
  });

  it('returns null when there is no card', () => {
    const g = scene({ bg: 150, border: 150, noise: 25, corners: [{ x: -10, y: -10 }, { x: -5, y: -10 }, { x: -5, y: -5 }, { x: -10, y: -5 }] });
    expect(detectCard(g)).toBeNull();
  });
});

describe('orderQuad', () => {
  it('orders clockwise from top-left with the short edge on top', () => {
    const q = [
      { x: 300, y: 450 },
      { x: 60, y: 100 },
      { x: 80, y: 460 },
      { x: 290, y: 90 },
    ];
    expect(orderQuad(q)).toEqual([q[1], q[3], q[0], q[2]]);
  });
});
