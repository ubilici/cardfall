// Motion detection on a low-res view of the card zone.
// idle ──motion──▶ motion ──quiet──▶ settling ──still for stableMs──▶ capture (if the zone
// really changed since the previous capture) ──▶ idle

import type { Sensitivity } from './store';

export type MotionState = 'idle' | 'motion' | 'settling' | 'paused' | 'stopped';

export interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SAMPLE_W = 48;
const SAMPLE_H = 64;
const TICK_MS = 66;

const THRESHOLDS: Record<Sensitivity, { motion: number; newCard: number }> = {
  high: { motion: 0.012, newCard: 0.05 },
  medium: { motion: 0.025, newCard: 0.08 },
  low: { motion: 0.06, newCard: 0.12 },
};

/** Fraction of pixels whose brightness changed by more than `t`. With `normalize`, global brightness shifts are ignored. */
export function changedFraction(a: Uint8ClampedArray, b: Uint8ClampedArray, t: number, normalize = false): number {
  let shift = 0;
  if (normalize) {
    let sa = 0,
      sb = 0;
    for (let i = 0; i < a.length; i++) {
      sa += a[i];
      sb += b[i];
    }
    shift = (sb - sa) / a.length;
  }
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(b[i] - a[i] - shift) > t) n++;
  return n / a.length;
}

export class MotionDetector {
  state: MotionState = 'stopped';
  /** Last frame-to-frame changed fraction (0–1), for the UI meter. */
  level = 0;
  /** Changed fraction vs the last captured frame. */
  refDiff = 0;
  sensitivity: Sensitivity = 'medium';
  stableMs = 300;

  onCapture: () => void = () => {};
  onState: (s: MotionState) => void = () => {};

  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private prev: Uint8ClampedArray | null = null;
  private ref: Uint8ClampedArray | null = null;
  private settleStart = 0;
  private lastTick = 0;
  private lastRefCheck = 0;
  private handle = 0;
  private running = false;
  /** Loop generation: a restarted loop invalidates callbacks still pending from the old one. */
  private gen = 0;
  private lastFrameAt = 0;
  private watchdog = 0;

  constructor(
    private video: HTMLVideoElement,
    private zone: () => Zone | null,
  ) {
    this.canvas.width = SAMPLE_W;
    this.canvas.height = SAMPLE_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.prev = null;
    this.set('idle');
    this.restartLoop();
    // requestVideoFrameCallback only fires for frames the browser presents. If the video was
    // paused or hidden (a full-screen panel, a background tab), the chain stops: restart it.
    clearInterval(this.watchdog);
    this.watchdog = window.setInterval(() => {
      if (this.running && performance.now() - this.lastFrameAt > 1500) this.restartLoop();
    }, 1000);
  }

  stop() {
    this.running = false;
    this.set('stopped');
    cancelAnimationFrame(this.handle);
    clearInterval(this.watchdog);
  }

  /** Starts a fresh frame loop (old pending callbacks are ignored). */
  restartLoop() {
    this.gen++;
    this.lastFrameAt = performance.now();
    this.schedule(this.gen);
  }

  pause() {
    if (this.state !== 'stopped') this.set('paused');
  }

  /** After a pause, re-check the zone: a card that landed meanwhile still gets captured. */
  resume() {
    if (this.state !== 'paused') return;
    this.prev = null;
    this.settleStart = performance.now();
    this.set('settling');
  }

  /** Treat what is in the zone now as already captured (e.g. the card lying there at start). */
  resetReference() {
    this.ref = this.sample();
  }

  /** Manual capture ("Scan now"). */
  forceCapture() {
    this.ref = this.sample();
    this.onCapture();
  }

  private set(s: MotionState) {
    if (s === this.state) return;
    this.state = s;
    this.onState(s);
  }

  private schedule(gen: number) {
    if (!this.running || gen !== this.gen) return;
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => this.tick(gen));
    else this.handle = requestAnimationFrame(() => this.tick(gen));
  }

  private sample(): Uint8ClampedArray | null {
    const z = this.zone();
    if (!z || !this.video.videoWidth) return null;
    this.ctx.drawImage(this.video, z.x, z.y, z.w, z.h, 0, 0, SAMPLE_W, SAMPLE_H);
    const rgba = this.ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const g = new Uint8ClampedArray(SAMPLE_W * SAMPLE_H);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    return g;
  }

  private tick(gen: number) {
    if (!this.running || gen !== this.gen) return;
    const now = performance.now();
    this.lastFrameAt = now;
    if (now - this.lastTick >= TICK_MS && this.state !== 'paused') {
      this.lastTick = now;
      this.step(now);
    }
    this.schedule(gen);
  }

  private step(now: number) {
    const cur = this.sample();
    if (!cur) return;
    if (!this.ref) this.ref = cur;
    if (!this.prev) {
      this.prev = cur;
      return;
    }
    const T = THRESHOLDS[this.sensitivity];
    const frac = changedFraction(this.prev, cur, 18);
    this.prev = cur;
    this.level = frac;
    const still = frac < T.motion * 0.4;

    switch (this.state) {
      case 'idle':
        if (frac > T.motion) this.set('motion');
        else if (now - this.lastRefCheck > 500) {
          // Safety net: zone changed without us seeing the motion (dropped frames, slow slide).
          this.lastRefCheck = now;
          this.refDiff = changedFraction(this.ref, cur, 28, true);
          if (this.refDiff > T.newCard) {
            this.settleStart = now;
            this.set('settling');
          }
        }
        break;
      case 'motion':
        if (still) {
          this.settleStart = now;
          this.set('settling');
        }
        break;
      case 'settling':
        if (!still) {
          this.set('motion');
        } else if (now - this.settleStart >= this.stableMs) {
          this.refDiff = changedFraction(this.ref, cur, 28, true);
          this.set('idle');
          if (this.refDiff > T.newCard) {
            this.ref = cur;
            this.onCapture();
          }
        }
        break;
    }
  }
}
