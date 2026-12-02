import type { Point } from '../geometry';

/** Maps between video pixel coordinates and an element showing it with object-fit: contain. */
export class VideoMapper {
  constructor(
    private video: HTMLVideoElement,
    private el: HTMLElement,
  ) {}

  private layout() {
    const r = this.el.getBoundingClientRect();
    const vw = this.video.videoWidth || 1;
    const vh = this.video.videoHeight || 1;
    const s = Math.min(r.width / vw, r.height / vh);
    return { r, s, ox: (r.width - vw * s) / 2, oy: (r.height - vh * s) / 2 };
  }

  /** Client (viewport) coordinates → video pixels. */
  toVideo(clientX: number, clientY: number): Point {
    const { r, s, ox, oy } = this.layout();
    return { x: (clientX - r.left - ox) / s, y: (clientY - r.top - oy) / s };
  }

  /** Video pixels → element-local CSS pixels. */
  toLocal(p: Point): Point {
    const { s, ox, oy } = this.layout();
    return { x: ox + p.x * s, y: oy + p.y * s };
  }

  get scale() {
    return this.layout().s;
  }
}

/** Keeps a canvas the size of its element at device pixel ratio; returns a context in CSS pixels. */
export function fitCanvas(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  return ctx;
}

export function strokePoly(ctx: CanvasRenderingContext2D, pts: Point[], color: string, width = 2, dash: number[] = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}
