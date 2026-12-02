import { describe, expect, it } from 'vitest';
import { applyH, cardToImage, isConvexQuad, pixelsPerMm, type Quad } from '../src/geometry';
import { changedFraction } from '../src/motion';

const quad: Quad = [
  { x: 100, y: 200 },
  { x: 600, y: 180 },
  { x: 640, y: 900 },
  { x: 120, y: 920 },
];

describe('homography', () => {
  it('maps card corners onto the quad', () => {
    const H = cardToImage(quad)!;
    const pts = [applyH(H, 0, 0), applyH(H, 1, 0), applyH(H, 1, 1), applyH(H, 0, 1)];
    pts.forEach((p, i) => {
      expect(p.x).toBeCloseTo(quad[i].x, 6);
      expect(p.y).toBeCloseTo(quad[i].y, 6);
    });
  });

  it('estimates pixel density', () => {
    const rect: Quad = [
      { x: 0, y: 0 },
      { x: 630, y: 0 },
      { x: 630, y: 880 },
      { x: 0, y: 880 },
    ];
    expect(pixelsPerMm(cardToImage(rect)!, { u0: 0, v0: 0.9, u1: 0.5, v1: 1 })).toBeCloseTo(10, 5);
  });

  it('rejects self-intersecting corner order', () => {
    expect(isConvexQuad(quad)).toBe(true);
    expect(isConvexQuad([quad[0], quad[2], quad[1], quad[3]])).toBe(false);
  });
});

describe('changedFraction', () => {
  it('ignores global brightness shifts when normalising', () => {
    const a = new Uint8ClampedArray(100).map((_, i) => i);
    const b = a.map((v) => v + 40);
    expect(changedFraction(a, b, 20)).toBe(1);
    expect(changedFraction(a, b, 20, true)).toBe(0);
  });
});
