// Foil separator classifier: tells the glyph between set code and language apart —
// "•" (non-foil) vs "★" (foil) — by matching it against rendered templates.
// The glyph is tiny (often 8–15 px), blurred and noisy, so the template is rendered at several
// sizes, blurs and sub-pixel shifts and compared by normalised cross-correlation (NCC), which
// ignores brightness and contrast. Pure functions: unit-tested without a browser.

import type { GrayImage } from './imageproc';

export type SeparatorKind = 'star' | 'disc';

/** Regular five-pointed star: inner/outer radius ratio of the ★ glyph. */
const STAR_INNER = 0.382;
/** Star bounding box relative to its outer radius (point up): width 2·sin 72°, height 1 + cos 36°. */
const STAR_BOX_W = 2 * Math.sin((72 * Math.PI) / 180);
const STAR_BOX_H = 1 + Math.cos((36 * Math.PI) / 180);

function starPolygon(cx: number, cy: number, R: number, inner = STAR_INNER, rot = 0): [number, number][] {
  // Vertical centre of the bounding box sits below the circumcentre: shift so (cx, cy) is the box centre.
  const oy = cy + R * (1 - STAR_BOX_H / 2);
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + rot + (i * Math.PI) / 5;
    const r = i % 2 ? R * inner : R;
    pts.push([cx + r * Math.cos(a), oy + r * Math.sin(a)]);
  }
  return pts;
}

function inPolygon(x: number, y: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface ShapeParams {
  kind: SeparatorKind;
  /** Centre of the glyph's bounding box, in pixels. */
  cx: number;
  cy: number;
  /** Glyph bounding-box height in pixels. */
  size: number;
  /** Star inner radius ratio / rotation (radians): only varied by tests. */
  inner?: number;
  rot?: number;
}

/** Ink coverage (0…1) of a shape on a w×h grid, 4×4 supersampled. */
export function renderShape(w: number, h: number, s: ShapeParams): Float32Array {
  const out = new Float32Array(w * h);
  const SS = 4;
  let test: (x: number, y: number) => boolean;
  let bx0: number, bx1: number, by0: number, by1: number;
  if (s.kind === 'disc') {
    const r = s.size / 2;
    test = (x, y) => (x - s.cx) ** 2 + (y - s.cy) ** 2 <= r * r;
    [bx0, bx1, by0, by1] = [s.cx - r, s.cx + r, s.cy - r, s.cy + r];
  } else {
    const R = s.size / STAR_BOX_H;
    const poly = starPolygon(s.cx, s.cy, R, s.inner, s.rot);
    test = (x, y) => inPolygon(x, y, poly);
    [bx0, bx1, by0, by1] = [s.cx - R * 1.1, s.cx + R * 1.1, s.cy - R * 1.1, s.cy + R * 1.1];
  }
  const x0 = Math.max(0, Math.floor(bx0)),
    x1 = Math.min(w, Math.ceil(bx1) + 1);
  const y0 = Math.max(0, Math.floor(by0)),
    y1 = Math.min(h, Math.ceil(by1) + 1);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      let n = 0;
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) if (test(x + (i + 0.5) / SS, y + (j + 0.5) / SS)) n++;
      out[y * w + x] = n / (SS * SS);
    }
  return out;
}

/** Separable Gaussian blur (clamped edges). sigma ≤ 0.2 returns the input. */
export function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0.2) return src;
  const rad = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * rad + 1);
  let sum = 0;
  for (let i = -rad; i <= rad; i++) sum += k[i + rad] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -rad; i <= rad; i++) v += k[i + rad] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -rad; i <= rad; i++) v += k[i + rad] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = v;
    }
  return out;
}

/** Normalised cross-correlation of two equally sized arrays (−1…1; 0 when one is flat). */
export function ncc(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0,
    saa = 0,
    sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma,
      db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

export interface TemplateMatch {
  /** Best NCC against a ★ template / a • template. */
  star: number;
  disc: number;
  /**
   * Star-vs-disc evidence: the variance the star fit explains beyond the disc fit, relative to what
   * neither explains (noise, blur, print defects). > 0 looks like a star; near 0 = can't tell.
   */
  evidence: number;
}

const SIGMAS = [0, 0.7, 1.3, 2.1, 3];
const SCALES = [0.95, 1.1, 1.3];
const SHIFTS = [-1, 0, 1];

/**
 * Matches the glyph whose (thresholded) bounding box is `box` against ★ and • templates.
 * The patch around it is taken from a dark-on-light grayscale image; ink = darkness.
 */
export function matchSeparator(img: GrayImage, box: { x: number; y: number; w: number; h: number }): TemplateMatch | null {
  const size = Math.max(box.w, box.h);
  const m = Math.max(2, Math.round(size * 0.35));
  const x0 = Math.max(0, box.x - m),
    y0 = Math.max(0, box.y - m);
  const x1 = Math.min(img.w, box.x + box.w + m),
    y1 = Math.min(img.h, box.y + box.h + m);
  const w = x1 - x0,
    h = y1 - y0;
  if (w < 4 || h < 4) return null;
  const patch = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) patch[y * w + x] = 255 - img.data[(y0 + y) * img.w + x0 + x];
  // Box centre in patch coordinates (pixel centres at +0.5).
  const cx = box.x - x0 + box.w / 2,
    cy = box.y - y0 + box.h / 2;
  const best = { star: -1, disc: -1 };
  for (const kind of ['star', 'disc'] as const) {
    for (const sc of SCALES) {
      // A thresholded blurry star loses its tips: its box is smaller than the glyph.
      const base = kind === 'star' ? Math.max(box.h, (box.w * STAR_BOX_H) / STAR_BOX_W) : size;
      for (const dy of SHIFTS)
        for (const dx of SHIFTS) {
          const t = renderShape(w, h, { kind, cx: cx + dx * 0.75, cy: cy + dy * 0.75, size: base * sc });
          for (const sg of SIGMAS) {
            const v = ncc(patch, gaussianBlur(t, w, h, sg));
            if (v > best[kind]) best[kind] = v;
          }
        }
    }
  }
  const evidence = (best.star ** 2 - best.disc ** 2) / Math.max(0.01, 1 - Math.max(best.star, best.disc) ** 2);
  return { ...best, evidence };
}

export type FoilVerdict = 'foil' | 'nonfoil' | 'unsure';

/** Evidence needed either way; in between (heavy blur, tiny glyph) the user is asked. */
export const FOIL_EVIDENCE = 0.5;

export function foilVerdict(m: TemplateMatch): FoilVerdict {
  return m.evidence >= FOIL_EVIDENCE ? 'foil' : m.evidence <= -FOIL_EVIDENCE ? 'nonfoil' : 'unsure';
}
