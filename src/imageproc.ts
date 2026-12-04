import { applyH, type CardRect, type Homography } from './geometry';

export interface GrayImage {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

/** A crop of the camera frame (RGBA) positioned at (offX, offY) in full-frame pixels. */
export interface FrameRegion {
  data: Uint8ClampedArray;
  w: number;
  h: number;
  offX: number;
  offY: number;
}

export function newGray(w: number, h: number, fill = 0): GrayImage {
  const data = new Uint8ClampedArray(w * h);
  if (fill) data.fill(fill);
  return { w, h, data };
}

/**
 * Perspective-rectifies a card region into a grayscale image of outW×outH,
 * sampling the frame with bilinear interpolation.
 */
export function warpGray(src: FrameRegion, H: Homography, r: CardRect, outW: number, outH: number): GrayImage {
  const out = newGray(outW, outH);
  const { data, w, h, offX, offY } = src;
  const du = (r.u1 - r.u0) / outW;
  const dv = (r.v1 - r.v0) / outH;
  const lum = (i: number) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  for (let j = 0; j < outH; j++) {
    const v = r.v0 + (j + 0.5) * dv;
    for (let i = 0; i < outW; i++) {
      const u = r.u0 + (i + 0.5) * du;
      const p = applyH(H, u, v);
      const x = p.x - offX - 0.5;
      const y = p.y - offY - 0.5;
      const x0 = Math.floor(x),
        y0 = Math.floor(y);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) continue;
      const fx = x - x0,
        fy = y - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + w * 4;
      const i11 = i01 + 4;
      const top = lum(i00) * (1 - fx) + lum(i10) * fx;
      const bot = lum(i01) * (1 - fx) + lum(i11) * fx;
      out.data[j * outW + i] = top * (1 - fy) + bot * fy;
    }
  }
  return out;
}

export function percentile(g: GrayImage, p: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
  const target = p * g.data.length;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 255;
}

/**
 * Normalises contrast and makes text dark-on-light (what Tesseract expects).
 * Collector info is usually light text on a black border, so most frames get inverted.
 */
export function normalizeForOcr(g: GrayImage): { img: GrayImage; inverted: boolean } {
  const median = percentile(g, 0.5);
  const inverted = median < 128;
  const lo = percentile(g, 0.02);
  const hi = percentile(g, 0.98);
  const span = Math.max(1, hi - lo);
  const out = newGray(g.w, g.h);
  for (let i = 0; i < g.data.length; i++) {
    let v = ((g.data[i] - lo) * 255) / span;
    if (inverted) v = 255 - v;
    out.data[i] = v;
  }
  return { img: out, inverted };
}

/** Local-mean adaptive threshold (Bradley). Robust to uneven light and soft glare. */
export function adaptiveBinarize(g: GrayImage, window: number, t = 0.12): GrayImage {
  const { w, h, data } = g;
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
    }
  }
  const out = newGray(w, h);
  const r = Math.max(2, Math.floor(window / 2));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r),
      y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r),
        x1 = Math.min(w - 1, x + r);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + x1 + 1] -
        integral[y0 * (w + 1) + x1 + 1] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      out.data[y * w + x] = data[y * w + x] * count < sum * (1 - t) ? 0 : 255;
    }
  }
  return out;
}

export function pad(g: GrayImage, n: number, fill = 255): GrayImage {
  const out = newGray(g.w + 2 * n, g.h + 2 * n, fill);
  for (let y = 0; y < g.h; y++) out.data.set(g.data.subarray(y * g.w, (y + 1) * g.w), (y + n) * out.w + n);
  return out;
}

export function grayToCanvas(g: GrayImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = g.w;
  c.height = g.h;
  drawGray(c, g);
  return c;
}

export function drawGray(c: HTMLCanvasElement, g: GrayImage) {
  if (c.width !== g.w) c.width = g.w;
  if (c.height !== g.h) c.height = g.h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(g.w, g.h);
  for (let i = 0, j = 0; i < g.data.length; i++, j += 4) {
    const v = g.data[i];
    img.data[j] = img.data[j + 1] = img.data[j + 2] = v;
    img.data[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function boxBlur(g: GrayImage, r: number): GrayImage {
  const { w, h } = g;
  const tmp = new Float32Array(w * h);
  const out = newGray(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0,
        n = 0;
      for (let k = -r; k <= r; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < w) {
          s += g.data[y * w + xx];
          n++;
        }
      }
      tmp[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0,
        n = 0;
      for (let k = -r; k <= r; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < h) {
          s += tmp[yy * w + x];
          n++;
        }
      }
      out.data[y * w + x] = s / n;
    }
  }
  return out;
}

export type Level = 'good' | 'ok' | 'bad';

export interface Quality {
  /** Edge sharpness: high-percentile |Laplacian| relative to contrast (≈0.1 blurry … 0.6+ crisp). */
  sharpness: number;
  /** Luminance spread p95 − p5 (0–255). */
  contrast: number;
  /** Fraction of pixels blown out after a blur (thin white text does not count, glare patches do). */
  glare: number;
  /** Camera pixels per millimetre on the card. */
  pxPerMm: number;
  levels: { sharpness: Level; contrast: Level; glare: Level; resolution: Level };
  overall: Level;
}

/** Thresholds are first guesses; tune them with real drop-stand footage. */
export const QUALITY_THRESHOLDS = {
  sharpness: { good: 0.35, ok: 0.2 },
  contrast: { good: 110, ok: 60 },
  glare: { good: 0.01, ok: 0.04 },
  pxPerMm: { good: 9, ok: 6 },
};

/** Quality metrics. `g` must be sampled at roughly native camera resolution for sharpness to mean anything. */
export function measureQuality(g: GrayImage, pxPerMm: number): Quality {
  const { w, h, data } = g;
  const p5 = percentile(g, 0.05);
  const p95 = percentile(g, 0.95);
  const contrast = p95 - p5;

  const laps = new Uint16Array(Math.max(0, (w - 2) * (h - 2)));
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      laps[n++] = Math.min(1020, Math.abs(l));
    }
  }
  laps.sort();
  const lapHi = laps.length ? laps[Math.floor(laps.length * 0.995)] : 0;
  const sharpness = contrast > 0 ? lapHi / contrast : 0;

  const blurred = boxBlur(g, 2);
  let sat = 0;
  for (let i = 0; i < blurred.data.length; i++) if (blurred.data[i] >= 245) sat++;
  const glare = sat / Math.max(1, blurred.data.length);

  const T = QUALITY_THRESHOLDS;
  const hiGood = (v: number, t: { good: number; ok: number }): Level => (v >= t.good ? 'good' : v >= t.ok ? 'ok' : 'bad');
  const loGood = (v: number, t: { good: number; ok: number }): Level => (v <= t.good ? 'good' : v <= t.ok ? 'ok' : 'bad');
  const levels = {
    sharpness: hiGood(sharpness, T.sharpness),
    contrast: hiGood(contrast, T.contrast),
    glare: loGood(glare, T.glare),
    resolution: hiGood(pxPerMm, T.pxPerMm),
  };
  const vals = Object.values(levels);
  const overall: Level = vals.includes('bad') ? 'bad' : vals.includes('ok') ? 'ok' : 'good';
  return { sharpness, contrast, glare, pxPerMm, levels, overall };
}

export interface BlobShape {
  /** Dark pixels / bounding-box area: ≈0.75+ for a bullet •, ≈0.35–0.55 for a star ★. */
  fill: number;
  /** Mean width of the top 30 % of rows / max row width: ≈0.6+ for a disc, low for a star's top spike. */
  topRatio: number;
  w: number;
  h: number;
  /** Blob size relative to the text height. */
  relSize: number;
  /** Bounding box top-left in image pixels. */
  x: number;
  y: number;
}

/**
 * Largest dark blob inside a rectangle of a dark-on-light grayscale image, thresholded halfway
 * between local background and ink (sharper than the OCR binarisation, which fattens shapes).
 * Used to tell the collector-line separator apart: • (non-foil) vs ★ (foil).
 */
export function largestBlob(g: GrayImage, x0: number, y0: number, x1: number, y1: number, textH: number): BlobShape | null {
  x0 = Math.max(0, Math.floor(x0));
  y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(g.w, Math.ceil(x1));
  y1 = Math.min(g.h, Math.ceil(y1));
  const W = x1 - x0,
    H = y1 - y0;
  if (W < 2 || H < 2) return null;
  let lo = 255,
    hi = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const v = g.data[y * g.w + x];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  if (hi - lo < 40) return null;
  const thr = (lo + hi) / 2;
  const dark = (x: number, y: number) => g.data[y * g.w + x] < thr;
  const label = new Int32Array(W * H).fill(-1);
  let best = -1,
    bestCount = 0,
    bestBox = [0, 0, 0, 0];
  const stack: number[] = [];
  let id = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const li = (y - y0) * W + (x - x0);
      if (label[li] >= 0 || !dark(x, y)) continue;
      let count = 0,
        bx0 = x,
        bx1 = x,
        by0 = y,
        by1 = y;
      stack.push(x, y);
      label[li] = id;
      while (stack.length) {
        const cy = stack.pop()!,
          cx = stack.pop()!;
        count++;
        if (cx < bx0) bx0 = cx;
        if (cx > bx1) bx1 = cx;
        if (cy < by0) by0 = cy;
        if (cy > by1) by1 = cy;
        for (const [nx, ny] of [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ]) {
          if (nx < x0 || ny < y0 || nx >= x1 || ny >= y1) continue;
          const ni = (ny - y0) * W + (nx - x0);
          if (label[ni] >= 0 || !dark(nx, ny)) continue;
          label[ni] = id;
          stack.push(nx, ny);
        }
      }
      // Blobs cut by the left/right edge are slivers of the neighbouring letters, not the separator.
      const touchesEdge = bx0 === x0 || bx1 === x1 - 1;
      if (!touchesEdge && count > bestCount) {
        bestCount = count;
        best = id;
        bestBox = [bx0, by0, bx1, by1];
      }
      id++;
    }
  }
  if (best < 0) return null;
  const [bx0, by0, bx1, by1] = bestBox;
  const w = bx1 - bx0 + 1,
    h = by1 - by0 + 1;
  const rows: number[] = [];
  for (let y = by0; y <= by1; y++) {
    let n = 0;
    for (let x = bx0; x <= bx1; x++) if (label[(y - y0) * W + (x - x0)] === best) n++;
    rows.push(n);
  }
  const maxRow = Math.max(...rows);
  const top = rows.slice(0, Math.max(1, Math.round(h * 0.3)));
  const topRatio = top.reduce((a, b) => a + b, 0) / top.length / Math.max(1, maxRow);
  return { fill: bestCount / (w * h), topRatio, w, h, x: bx0, y: by0, relSize: Math.max(w, h) / Math.max(1, textH) };
}
