// Automatic card detection for calibration: finds the card's quadrilateral in a (downscaled)
// grayscale frame. No OpenCV — a few classic steps:
//   1. candidate regions from three masks: dark objects, light objects (Otsu) and areas enclosed
//      by edges (Sobel) — so black- and white-bordered cards work on light or dark backgrounds;
//   2. per region: convex hull → reduce to 4 corners → refine each side with a line fit and
//      intersect them (cards have rounded corners; the model needs the sharp virtual corners);
//   3. score by card shape (63×88 aspect, right angles, how well the quad fills the hull).

import { CARD_H_MM, CARD_W_MM, isConvexQuad, type Point } from './geometry';
import { boxBlur, type GrayImage } from './imageproc';

export interface Detection {
  /** Corners TL, TR, BR, BL (top = the short edge nearest the top of the image), in image px. */
  quad: Point[];
  score: number;
  method: 'dark' | 'light' | 'edges';
}

const CARD_RATIO = CARD_W_MM / CARD_H_MM; // ≈0.716

export function otsu(g: GrayImage): number {
  const hist = new Float64Array(256);
  for (const v of g.data) hist[v]++;
  const total = g.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0,
    wB = 0,
    best = 0,
    t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB,
      mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

type Mask = Uint8Array;

function morph(m: Mask, w: number, h: number, r: number, dilate: boolean): Mask {
  // Separable square structuring element.
  const tmp = new Uint8Array(m.length);
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r && v === (dilate ? 0 : 1); k++) {
        const xx = x + k;
        if (xx < 0 || xx >= w) continue;
        if (dilate ? m[y * w + xx] : !m[y * w + xx]) v = dilate ? 1 : 0;
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r && v === (dilate ? 0 : 1); k++) {
        const yy = y + k;
        if (yy < 0 || yy >= h) continue;
        if (dilate ? tmp[yy * w + x] : !tmp[yy * w + x]) v = dilate ? 1 : 0;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Connected components (4-neighbour). Returns per-component outline points (row/column extremes) + area. */
function components(m: Mask, w: number, h: number, minArea: number): { points: Point[]; area: number; touches: number }[] {
  const label = new Int32Array(m.length).fill(-1);
  const out: { points: Point[]; area: number; touches: number }[] = [];
  const stack: number[] = [];
  let id = 0;
  for (let start = 0; start < m.length; start++) {
    if (!m[start] || label[start] >= 0) continue;
    const rowMin = new Map<number, number>(),
      rowMax = new Map<number, number>(),
      colMin = new Map<number, number>(),
      colMax = new Map<number, number>();
    let area = 0,
      touches = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w,
        y = (i / w) | 0;
      area++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches++;
      if (!(rowMin.get(y)! <= x)) rowMin.set(y, x);
      if (!(rowMax.get(y)! >= x)) rowMax.set(y, x);
      if (!(colMin.get(x)! <= y)) colMin.set(x, y);
      if (!(colMax.get(x)! >= y)) colMax.set(x, y);
      if (x > 0 && m[i - 1] && label[i - 1] < 0) (label[i - 1] = id), stack.push(i - 1);
      if (x < w - 1 && m[i + 1] && label[i + 1] < 0) (label[i + 1] = id), stack.push(i + 1);
      if (y > 0 && m[i - w] && label[i - w] < 0) (label[i - w] = id), stack.push(i - w);
      if (y < h - 1 && m[i + w] && label[i + w] < 0) (label[i + w] = id), stack.push(i + w);
    }
    id++;
    if (area < minArea) continue;
    const points: Point[] = [];
    rowMin.forEach((x, y) => points.push({ x, y }));
    rowMax.forEach((x, y) => points.push({ x: x + 1, y }));
    colMin.forEach((y, x) => points.push({ x, y }));
    colMax.forEach((y, x) => points.push({ x, y: y + 1 }));
    out.push({ points, area, touches });
  }
  return out;
}

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Andrew's monotone chain; returns the hull counter-clockwise (in y-down image coords: clockwise on screen). */
export function convexHull(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const lower: Point[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Point[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function polyArea(p: Point[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i].x * p[j].y - p[j].x * p[i].y;
  }
  return Math.abs(a) / 2;
}

/** Thins a hull to at most `max` vertices by dropping the flattest ones (keeps the shape for the search below). */
function thin(hull: Point[], max: number): Point[] {
  const p = [...hull];
  while (p.length > max) {
    let best = 0,
      bestA = Infinity;
    for (let k = 0; k < p.length; k++) {
      const area = Math.abs(cross(p[(k - 1 + p.length) % p.length], p[k], p[(k + 1) % p.length]));
      if (area < bestA) {
        bestA = area;
        best = k;
      }
    }
    p.splice(best, 1);
  }
  return p;
}

/**
 * Largest-area quadrilateral with corners on the hull. For a card the four corners are the
 * points farthest apart, so this finds them even when the hull has clusters of vertices at the
 * (rounded) corners. O(n⁴) on ≤ 36 vertices.
 */
function maxAreaQuad(hull: Point[]): Point[] {
  const p = thin(hull, 36);
  const n = p.length;
  if (n <= 4) return p;
  const tri = (a: number, b: number, c: number) => Math.abs(cross(p[a], p[b], p[c])) / 2;
  let best = -1,
    q = [0, 1, 2, 3];
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++) {
        const abc = tri(a, b, c);
        for (let d = c + 1; d < n; d++) {
          const area = abc + tri(a, c, d);
          if (area > best) {
            best = area;
            q = [a, b, c, d];
          }
        }
      }
  return q.map((i) => p[i]);
}

/** Least-squares line through points (as point + unit direction). */
function fitLine(pts: Point[]): { p: Point; d: Point } | null {
  if (pts.length < 2) return null;
  let mx = 0,
    my = 0;
  for (const q of pts) {
    mx += q.x;
    my += q.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const q of pts) {
    const dx = q.x - mx,
      dy = q.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function intersect(a: { p: Point; d: Point }, b: { p: Point; d: Point }): Point | null {
  const den = a.d.x * b.d.y - a.d.y * b.d.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
  return { x: a.p.x + t * a.d.x, y: a.p.y + t * a.d.y };
}

/**
 * Refines corners: for each side, fits a line to the region's outline pixels that lie along it
 * (ignoring the ends, which bend into the rounded corners) and intersects neighbouring sides.
 */
function refine(outline: Point[], q: Point[]): Point[] {
  const lines = q.map((a, k) => {
    const b = q[(k + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len,
      ny = (b.x - a.x) / len;
    const tol = Math.max(2, len * 0.02);
    const pts = outline.filter((p) => {
      const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len);
      return t > 0.15 && t < 0.85 && Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny) < tol;
    });
    return fitLine(pts.length >= 5 ? pts : [a, b]);
  });
  return q.map((p, k) => {
    const prev = lines[(k + 3) % 4],
      cur = lines[k];
    const x = prev && cur && intersect(prev, cur);
    // Reject a wild intersection (nearly parallel neighbours): keep the hull corner.
    return x && Math.hypot(x.x - p.x, x.y - p.y) < 0.15 * Math.hypot(q[(k + 2) % 4].x - p.x, q[(k + 2) % 4].y - p.y) ? x : p;
  });
}

function sample(g: GrayImage, x: number, y: number): number {
  const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(x))),
    y0 = Math.max(0, Math.min(g.h - 2, Math.floor(y)));
  const fx = Math.max(0, Math.min(1, x - x0)),
    fy = Math.max(0, Math.min(1, y - y0));
  const i = y0 * g.w + x0;
  const top = g.data[i] * (1 - fx) + g.data[i + 1] * fx;
  const bot = g.data[i + g.w] * (1 - fx) + g.data[i + g.w + 1] * fx;
  return top * (1 - fy) + bot * fy;
}

/**
 * Snaps each side to the strongest brightness step within ±`reach` px across it (sub-pixel),
 * fits a line through those points (with one outlier-trimming pass) and intersects the sides.
 * Makes the result independent of how the candidate region was found.
 */
export function snapToEdges(g: GrayImage, q: Point[], reach = 6): Point[] {
  const lines = q.map((a, k) => {
    const b = q[(k + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len,
      ny = (b.x - a.x) / len;
    const pts: Point[] = [];
    const steps = Math.max(8, Math.floor(len / 2));
    for (let i = 0; i <= steps; i++) {
      const t = 0.15 + (0.7 * i) / steps;
      const px = a.x + (b.x - a.x) * t,
        py = a.y + (b.y - a.y) * t;
      // Gradient profile across the side. The card outline is the OUTERMOST strong step: just inside
      // it there is often an even stronger one (black border → light title bar / frame).
      const profile: { s: number; d: number }[] = [];
      for (let s = -reach; s <= reach; s += 0.5) {
        profile.push({ s, d: Math.abs(sample(g, px + (s + 0.5) * nx, py + (s + 0.5) * ny) - sample(g, px + (s - 0.5) * nx, py + (s - 0.5) * ny)) });
      }
      const maxD = Math.max(...profile.map((p) => p.d));
      if (maxD < 12) continue;
      // Sides run clockwise on screen, so +n points into the card: outward = smallest s.
      const strong = profile.filter((p) => p.d >= maxD * 0.5);
      // Local peak of the outermost strong run.
      let k0 = profile.indexOf(strong[0]);
      while (k0 + 1 < profile.length && profile[k0 + 1].d > profile[k0].d) k0++;
      const bestS = profile[k0].s;
      pts.push({ x: px + bestS * nx, y: py + bestS * ny });
    }
    if (pts.length < 6) return null;
    let line = fitLine(pts)!;
    const resid = (p: Point) => Math.abs((p.x - line.p.x) * line.d.y - (p.y - line.p.y) * line.d.x);
    const kept = pts.filter((p) => resid(p) < 1.5);
    if (kept.length >= 6) line = fitLine(kept)!;
    return line;
  });
  return q.map((p, k) => {
    const prev = lines[(k + 3) % 4],
      cur = lines[k];
    const x = prev && cur && intersect(prev, cur);
    return x && Math.hypot(x.x - p.x, x.y - p.y) < reach * 2 ? x : p;
  });
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Orders corners TL, TR, BR, BL with the short card edge on top (portrait card). */
export function orderQuad(q: Point[]): Point[] {
  const c = { x: q.reduce((s, p) => s + p.x, 0) / 4, y: q.reduce((s, p) => s + p.y, 0) / 4 };
  // Clockwise on screen (y down) by angle around the centre, starting at the top-left-most corner.
  const sorted = [...q].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
  let start = 0;
  sorted.forEach((p, i) => {
    if (p.x + p.y < sorted[start].x + sorted[start].y) start = i;
  });
  let o = [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]);
  // Top edge must be a short edge; otherwise the card lies sideways: rotate by one corner.
  if (dist(o[0], o[1]) + dist(o[2], o[3]) > dist(o[1], o[2]) + dist(o[3], o[0])) o = [o[3], o[0], o[1], o[2]];
  return o;
}

function angleAt(a: Point, b: Point, c: Point): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y },
    v2 = { x: c.x - b.x, y: c.y - b.y };
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** 0–1 card-likeness of a quad given the hull it came from. */
export function scoreQuad(q: Point[], hullArea: number, imgArea: number): number {
  if (!isConvexQuad(q)) return 0;
  const area = polyArea(q);
  const frac = area / imgArea;
  if (frac < 0.04 || frac > 0.97) return 0;
  const fit = hullArea / area; // ≤ ~1 when the hull is quad-shaped
  if (fit < 0.88 || fit > 1.06) return 0;
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[1], q[2]) + dist(q[0], q[3])) / 2;
  const ratio = Math.min(w, h) / Math.max(w, h);
  const aspect = 1 - Math.abs(ratio - CARD_RATIO) / 0.16;
  if (aspect <= 0) return 0;
  const worstAngle = Math.max(...q.map((_, i) => Math.abs(90 - angleAt(q[(i + 3) % 4], q[i], q[(i + 1) % 4]))));
  const angles = 1 - worstAngle / 30;
  if (angles <= 0) return 0;
  return 0.45 * Math.min(1, fit) + 0.3 * aspect + 0.15 * angles + 0.1 * Math.min(1, frac * 3);
}

function sobelEdges(g: GrayImage): Mask {
  const { w, h, data } = g;
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = data[i - w + 1] + 2 * data[i + 1] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - 1] - data[i + w - 1];
      const gy = data[i + w - 1] + 2 * data[i + w] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - w] - data[i - w + 1];
      mag[i] = Math.hypot(gx, gy);
    }
  }
  const sorted = Float32Array.from(mag).sort();
  const t = Math.max(60, sorted[Math.floor(sorted.length * 0.88)]);
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = mag[i] >= t ? 1 : 0;
  return m;
}

/** Areas enclosed by edges: everything not reachable from the image border without crossing an edge. */
function enclosed(edges: Mask, w: number, h: number): Mask {
  const reached = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!edges[i] && !reached[i]) {
      reached[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) push(x), push((h - 1) * w + x);
  for (let y = 0; y < h; y++) push(y * w), push(y * w + w - 1);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = reached[i] ? 0 : 1; // edges + enclosed interiors
  return m;
}

/** Finds the most card-like quadrilateral, or null. Works best on images ~300–600 px on the long side. */
export function detectCard(src: GrayImage): Detection | null {
  const g = boxBlur(src, 1);
  const { w, h } = g;
  const minArea = w * h * 0.03;
  const t = otsu(g);
  const masks: [Detection['method'], Mask][] = [];
  const dark = new Uint8Array(w * h),
    light = new Uint8Array(w * h);
  for (let i = 0; i < g.data.length; i++) {
    dark[i] = g.data[i] < t ? 1 : 0;
    light[i] = g.data[i] >= t ? 1 : 0;
  }
  const close = (m: Mask) => morph(morph(m, w, h, 2, true), w, h, 2, false);
  masks.push(['dark', close(dark)], ['light', close(light)]);
  masks.push(['edges', enclosed(morph(sobelEdges(g), w, h, 1, true), w, h)]);

  let best: Detection | null = null;
  for (const [method, m] of masks) {
    for (const comp of components(m, w, h, minArea)) {
      // A region hugging the frame border is background, not a card lying in view.
      if (comp.touches > (w + h) * 0.25) continue;
      const hull = convexHull(comp.points);
      if (hull.length < 4) continue;
      const quad = orderQuad(refine(comp.points, maxAreaQuad(hull)));
      const score = scoreQuad(quad, polyArea(hull), w * h);
      if (score > (best?.score ?? 0.55)) best = { quad, score, method };
    }
  }
  if (best) best.quad = snapToEdges(g, best.quad);
  return best;
}

/** The same card with the title at the other end (180° turn). */
export function flipQuad(q: Point[]): Point[] {
  return [q[2], q[3], q[0], q[1]];
}
