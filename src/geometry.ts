// Perspective geometry: maps normalized card coordinates (u, v) ∈ [0,1]² to camera pixels.
// u runs left → right, v runs top (title) → bottom (collector info).

export interface Point {
  x: number;
  y: number;
}

/** Corners in camera pixel coordinates, in card order: TL, TR, BR, BL. */
export type Quad = [Point, Point, Point, Point];

/** Region of the card in normalized card coordinates. */
export interface CardRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** Physical MTG card size in millimetres. */
export const CARD_W_MM = 63;
export const CARD_H_MM = 88;

/** 3x3 homography, row-major. */
export type Homography = Float64Array;

/** Solves A·x = b (n×n) with partial pivoting. Returns null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Homography mapping src[i] → dst[i] for four point pairs. */
export function homographyFrom(src: Point[], dst: Point[]): Homography | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: X, y: Y } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    b.push(Y);
  }
  const h = solve(A, b);
  if (!h) return null;
  return Float64Array.from([...h, 1]);
}

/** Homography from unit card square to the given camera quad. */
export function cardToImage(quad: Quad): Homography | null {
  return homographyFrom(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    quad,
  );
}

export function applyH(H: Homography, u: number, v: number): Point {
  const w = H[6] * u + H[7] * v + H[8];
  return { x: (H[0] * u + H[1] * v + H[2]) / w, y: (H[3] * u + H[4] * v + H[5]) / w };
}

export function rectCorners(H: Homography, r: CardRect): Quad {
  return [applyH(H, r.u0, r.v0), applyH(H, r.u1, r.v0), applyH(H, r.u1, r.v1), applyH(H, r.u0, r.v1)];
}

export function boundingBox(pts: Point[], pad = 0, maxW = Infinity, maxH = Infinity) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  x0 = Math.max(0, Math.floor(x0 - pad));
  y0 = Math.max(0, Math.floor(y0 - pad));
  x1 = Math.min(maxW, Math.ceil(x1 + pad));
  y1 = Math.min(maxH, Math.ceil(y1 + pad));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Approximate camera pixels per millimetre inside a card rect (geometric mean of both axes). */
export function pixelsPerMm(H: Homography, r: CardRect): number {
  const q = rectCorners(H, r);
  const wPx = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const hPx = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const wMm = (r.u1 - r.u0) * CARD_W_MM;
  const hMm = (r.v1 - r.v0) * CARD_H_MM;
  return Math.sqrt((wPx / wMm) * (hPx / hMm));
}

/** Is the quad convex and non-degenerate (all cross products share sign)? */
export function isConvexQuad(q: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      b = q[(i + 1) % 4],
      c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * Where points move when the camera zoom changes from `from` to `to` (both × factors): zoom scales
 * the picture about its centre. Works on normalised (0–1) or pixel points via `cx`/`cy`.
 */
export function rezoomPoints<T extends Point>(pts: T[], from: number, to: number, cx = 0.5, cy = 0.5): T[] {
  const k = to / from;
  if (!isFinite(k) || k <= 0 || k === 1) return pts.map((p) => ({ ...p }));
  return pts.map((p) => ({ ...p, x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }));
}
