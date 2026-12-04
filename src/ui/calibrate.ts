// Calibration: tap the card's four corners on the live view (TL → TR → BR → BL, title side = top),
// fine-tune by dragging (relative drag + magnifier), check the rectified ROIs and their quality.

import { DEFAULT_ZOOM, FrameGrabber, type Camera } from '../camera';
import { isConvexQuad, rezoomPoints, type CardRect, type Point } from '../geometry';
import { drawGray, normalizeForOcr, type Quality } from '../imageproc';
import { detectCard, flipQuad } from '../cornerDetect';
import { CardGeometry, prepareCollector, readCollectorPass } from '../recognize';
import { knownSetCodes } from '../scryfall';
import { DEFAULT_COLLECTOR_ROI, DEFAULT_TITLE_ROI, type Calibration } from '../store';
import { clear, h, toast } from './dom';
import { fitCanvas, strokePoly, VideoMapper } from './overlay';
import { qualityView } from './quality';

const LABELS = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];
const HIT_RADIUS = 36;

export class CalibrationView {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private loupe: HTMLCanvasElement;
  private hint: HTMLElement;
  private qualityBox: HTMLElement;
  private collectorPreview = h('canvas', { class: 'roi-preview' });
  private titlePreview = h('canvas', { class: 'roi-preview' });
  private saveBtn: HTMLButtonElement;
  private panel: HTMLElement;
  private miniQuality: HTMLElement;
  private detailsBtn: HTMLButtonElement;
  private autoBtn: HTMLButtonElement;
  private zoomNow = 1;
  private detecting = false;
  private expanded = false;
  /** Zoom slider, always in the same place (right of the quality label). */
  private zoomBox = h('div', { class: 'calib-zoom' });
  private mapper: VideoMapper;
  private grabber = new FrameGrabber();

  private corners: Point[] = []; // video px
  private collectorRoi: CardRect = { ...DEFAULT_COLLECTOR_ROI };
  private titleRoi: CardRect = { ...DEFAULT_TITLE_ROI };
  private drag: { idx: number; start: Point; orig: Point; pointerId: number } | null = null;
  private raf = 0;
  private lastPreview = 0;
  private open = false;

  onSave: (c: Calibration) => void = () => {};
  /** Advanced mode: the Details button (read-region previews, measurements, region sliders). */
  advanced = false;
  onCancel: () => void = () => {};

  constructor(
    private camera: Camera,
    private stage: HTMLElement,
  ) {
    this.mapper = new VideoMapper(camera.video, stage);
    this.canvas = h('canvas', { class: 'calib-canvas' });
    this.loupe = h('canvas', { class: 'loupe', width: 260, height: 260 });
    this.hint = h('div', { class: 'calib-hint' });
    this.qualityBox = h('div', { class: 'quality-detail' });
    this.saveBtn = h('button', { class: 'primary save-btn', onclick: () => this.save() }, 'Save');

    this.miniQuality = h('span', { class: 'mini-q' });
    this.detailsBtn = h('button', { class: 'small', onclick: () => this.setExpanded(!this.expanded) }, 'Details ▴');
    this.autoBtn = h('button', { class: 'small primary', onclick: () => void this.autoDetect() }, 'Auto');
    const details = h(
      'div',
      { class: 'calib-details' },
      h('div', { class: 'roi-label' }, 'Collector info (set code / number) — what OCR will read:'),
      this.collectorPreview,
      h('div', { class: 'roi-label' }, 'Title line (fallback):'),
      this.titlePreview,
      this.qualityBox,
      h(
        'details',
        { class: 'advanced' },
        h('summary', {}, 'Adjust read regions'),
        h('p', { class: 'muted' }, 'Regions are in card coordinates (0 = left/top edge, 1 = right/bottom edge). Defaults fit the modern (2015+) frame.'),
        this.roiSliders('Collector', () => this.collectorRoi, (r) => (this.collectorRoi = r), DEFAULT_COLLECTOR_ROI),
        this.roiSliders('Title', () => this.titleRoi, (r) => (this.titleRoi = r), DEFAULT_TITLE_ROI),
      ),
    );
    this.panel = h(
      'div',
      { class: 'sheet calib-sheet collapsed' },
      h('div', { class: 'calib-bar' }, this.hint, this.autoBtn, this.detailsBtn),
      details,
      h('div', { class: 'calib-mid' }, this.miniQuality, this.zoomBox),
      h(
        'div',
        { class: 'calib-actions' },
        h('button', { onclick: () => this.close(true) }, 'Cancel'),
        h('button', { onclick: () => this.reset() }, 'Reset'),
        this.saveBtn,
      ),
    );
    const panel = this.panel;
    this.el = h('section', { class: 'calibrate', hidden: true }, this.canvas, this.loupe, panel);

    this.canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.canvas.addEventListener('pointercancel', (e) => this.pointerUp(e));
  }

  private roiSliders(name: string, get: () => CardRect, set: (r: CardRect) => void, def: CardRect) {
    const box = h('div', { class: 'roi-sliders' }, h('div', { class: 'roi-name' }, name));
    const keys: (keyof CardRect)[] = ['u0', 'u1', 'v0', 'v1'];
    const labels: Record<keyof CardRect, string> = { u0: 'left', u1: 'right', v0: 'top', v1: 'bottom' };
    const inputs = new Map<keyof CardRect, HTMLInputElement>();
    for (const k of keys) {
      const out = h('span', { class: 'val' });
      const input = h('input', {
        type: 'range',
        min: 0,
        max: 1,
        step: 0.002,
        oninput: () => {
          set({ ...get(), [k]: +input.value });
          out.textContent = (+input.value).toFixed(3);
        },
      });
      inputs.set(k, input);
      box.append(h('label', { class: 'slider' }, h('span', {}, labels[k]), input, out));
    }
    const sync = () => {
      for (const k of keys) {
        const input = inputs.get(k)!;
        input.value = String(get()[k]);
        (input.nextElementSibling as HTMLElement).textContent = get()[k].toFixed(3);
      }
    };
    box.append(h('button', { class: 'small', onclick: () => (set({ ...def }), sync()) }, 'Default'));
    (box as any)._sync = sync;
    return box;
  }

  private setExpanded(on: boolean) {
    this.expanded = on;
    this.panel.classList.toggle('collapsed', !on);
    this.detailsBtn.textContent = on ? 'Hide ▾' : 'Details ▴';
  }

  show(existing: Calibration | null) {
    this.setExpanded(false);
    this.detailsBtn.hidden = !this.advanced;
    this.open = true;
    this.el.hidden = false;
    const vw = this.camera.width,
      vh = this.camera.height;
    this.corners = existing ? existing.corners.map((p) => ({ x: p.x * vw, y: p.y * vh })) : [];
    this.collectorRoi = { ...(existing?.collectorRoi ?? DEFAULT_COLLECTOR_ROI) };
    this.titleRoi = { ...(existing?.titleRoi ?? DEFAULT_TITLE_ROI) };
    this.el.querySelectorAll<HTMLElement>('.roi-sliders').forEach((b) => (b as any)._sync?.());
    this.buildZoom(existing?.zoom);
    this.loop();
  }

  /** Zoom: − value + (0.1 steps; hold to repeat). Greyed out when the camera has no zoom. */
  private buildZoom(saved?: number) {
    clear(this.zoomBox);
    const z = this.camera.caps.zoom;
    const out = h('span', { class: 'val' }, '—');
    const minus = h('button', { class: 'zoom-step', 'aria-label': 'Zoom out' }, '−');
    const plus = h('button', { class: 'zoom-step', 'aria-label': 'Zoom in' }, '+');
    this.zoomBox.append(h('span', { class: 'zoom-label' }, 'Zoom'), minus, out, plus);
    if (!z) {
      // Same layout without zoom support, so nothing jumps around.
      minus.disabled = plus.disabled = true;
      this.zoomBox.title = 'This camera has no zoom in the browser';
      return;
    }
    this.zoomBox.title = '';
    this.zoomNow = this.camera.clampZoom(saved ?? DEFAULT_ZOOM);
    this.camera.setZoom(this.zoomNow).catch(() => undefined);
    const show = () => {
      out.textContent = `${this.zoomNow.toFixed(1)}×`;
      minus.disabled = this.zoomNow <= this.camera.clampZoom(-Infinity);
      plus.disabled = this.zoomNow >= this.camera.clampZoom(Infinity);
    };
    const step = (d: number) => {
      const to = this.camera.clampZoom(this.zoomNow + d);
      if (to === this.zoomNow) return;
      // Zoom scales the picture about its centre: the corners move with the card.
      this.corners = rezoomPoints(this.corners, this.zoomNow, to, this.camera.width / 2, this.camera.height / 2);
      this.zoomNow = to;
      this.camera.setZoom(to).catch(() => undefined);
      show();
    };
    for (const [btn, d] of [
      [minus, -0.1],
      [plus, 0.1],
    ] as const) {
      let timer = 0;
      const stop = () => clearTimeout(timer);
      const repeat = (delay: number) => {
        step(d);
        timer = window.setTimeout(() => repeat(90), delay);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        stop();
        repeat(450); // one step now; holding keeps stepping
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
      // Keyboard (Enter / Space) still works through click; pointer clicks are handled above.
      btn.addEventListener('click', (e) => e.detail === 0 && step(d));
    }
    show();
  }

  close(cancelled = false) {
    this.open = false;
    this.el.hidden = true;
    cancelAnimationFrame(this.raf);
    if (cancelled) this.onCancel();
  }

  private reset() {
    this.corners = [];
  }

  private save() {
    if (this.corners.length !== 4 || !isConvexQuad(this.corners)) return;
    const vw = this.camera.width,
      vh = this.camera.height;
    const cal: Calibration = {
      version: 1,
      corners: this.corners.map((p) => ({ x: p.x / vw, y: p.y / vh })) as Calibration['corners'],
      videoW: vw,
      videoH: vh,
      zoom: this.camera.caps.zoom ? this.zoomNow : this.camera.zoom,
      collectorRoi: { ...this.collectorRoi },
      titleRoi: { ...this.titleRoi },
      savedAt: new Date().toISOString(),
    };
    this.close();
    this.onSave(cal);
  }

  // ---- pointer handling ---------------------------------------------------------------

  private nearest(clientX: number, clientY: number): number {
    let best = -1,
      bestD = HIT_RADIUS;
    this.corners.forEach((c, i) => {
      const p = this.mapper.toLocal(c);
      const r = this.canvas.getBoundingClientRect();
      const d = Math.hypot(p.x - (clientX - r.left), p.y - (clientY - r.top));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  private clampVideo(p: Point): Point {
    return { x: Math.max(0, Math.min(this.camera.width, p.x)), y: Math.max(0, Math.min(this.camera.height, p.y)) };
  }

  private pointerDown(e: PointerEvent) {
    e.preventDefault();
    const idx = this.nearest(e.clientX, e.clientY);
    if (idx >= 0) {
      this.drag = { idx, start: { x: e.clientX, y: e.clientY }, orig: { ...this.corners[idx] }, pointerId: e.pointerId };
      this.canvas.setPointerCapture(e.pointerId);
    } else if (this.corners.length < 4) {
      const p = this.clampVideo(this.mapper.toVideo(e.clientX, e.clientY));
      this.corners.push(p);
      // Allow immediate fine-tuning of the point just placed.
      this.drag = { idx: this.corners.length - 1, start: { x: e.clientX, y: e.clientY }, orig: { ...p }, pointerId: e.pointerId };
      this.canvas.setPointerCapture(e.pointerId);
    }
  }

  private pointerMove(e: PointerEvent) {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    const s = this.mapper.scale;
    // Relative drag at reduced speed: precise placement without the finger hiding the point.
    const k = 0.5 / s;
    this.corners[this.drag.idx] = this.clampVideo({
      x: this.drag.orig.x + (e.clientX - this.drag.start.x) * k,
      y: this.drag.orig.y + (e.clientY - this.drag.start.y) * k,
    });
  }

  private pointerUp(e: PointerEvent) {
    if (this.drag?.pointerId === e.pointerId) this.drag = null;
  }

  // ---- rendering ----------------------------------------------------------------------

  private geometry(): CardGeometry | null {
    return this.geometryFor(this.corners);
  }

  private geometryFor(corners: Point[]): CardGeometry | null {
    if (corners.length !== 4 || !isConvexQuad(corners)) return null;
    const vw = this.camera.width,
      vh = this.camera.height;
    try {
      return new CardGeometry(
        {
          version: 1,
          corners: corners.map((p) => ({ x: p.x / vw, y: p.y / vh })) as Calibration['corners'],
          videoW: vw,
          videoH: vh,
          collectorRoi: this.collectorRoi,
          titleRoi: this.titleRoi,
          savedAt: '',
        },
        vw,
        vh,
      );
    } catch {
      return null;
    }
  }

  /**
   * Auto: finds the card outline in the current frame, then picks which end is the title by
   * reading the collector line both ways (the orientation where OCR finds set/number wins).
   */
  private async autoDetect() {
    if (this.detecting || !this.camera.width) return;
    this.detecting = true;
    this.autoBtn.disabled = true;
    this.autoBtn.textContent = 'Finding…';
    try {
      const quad = this.findQuad();
      if (!quad) {
        toast('No card found — place one card in the zone, or tap the corners yourself.', 3500);
        return;
      }
      this.autoBtn.textContent = 'Checking…';
      const [up, down] = await Promise.all([this.orientationScore(quad), this.orientationScore(flipQuad(quad))]);
      this.corners = down > up ? flipQuad(quad) : quad;
      toast(down === up ? 'Card found — check that the title is at the top (if not, Reset and tap the corners).' : 'Card found. Drag a corner to fine-tune.', 3000);
    } finally {
      this.detecting = false;
      this.autoBtn.disabled = false;
      this.autoBtn.textContent = 'Auto';
    }
  }

  /** Grabs a frame and finds the card outline in it (video px), or null. */
  private findQuad(): Point[] | null {
    const frame = this.grabber.grab(this.camera.video);
    const vw = frame.width,
      vh = frame.height;
    const scale = Math.min(1, 480 / Math.max(vw, vh));
    const small = document.createElement('canvas');
    small.width = Math.round(vw * scale);
    small.height = Math.round(vh * scale);
    const sctx = small.getContext('2d', { willReadFrequently: true })!;
    sctx.drawImage(frame, 0, 0, small.width, small.height);
    const rgba = sctx.getImageData(0, 0, small.width, small.height).data;
    const gray = new Uint8ClampedArray(small.width * small.height);
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    const found = detectCard({ w: small.width, h: small.height, data: gray });
    return found ? found.quad.map((p) => ({ x: p.x / scale, y: p.y / scale })) : null;
  }

  /** How readable the collector line is with this orientation (set + number found ≫ confidence). */
  private async orientationScore(corners: Point[]): Promise<number> {
    const geom = this.geometryFor(corners);
    if (!geom) return -1;
    try {
      const b = geom.roiBox(this.collectorRoi);
      const imgs = prepareCollector(geom.warpForOcr(this.grabber.region(b.x, b.y, b.w, b.h), this.collectorRoi));
      const r = await readCollectorPass('binary', imgs.binCanvas, imgs, await knownSetCodes());
      const p = r.parsed;
      return (p.setCandidates.length ? 2 : 0) + (p.numberCandidates.length ? 2 : 0) + (p.lang ? 1 : 0) + r.ocr.confidence / 200;
    } catch {
      return 0;
    }
  }

  private loop = () => {
    if (!this.open) return;
    this.draw();
    const now = performance.now();
    if (now - this.lastPreview > 400) {
      this.lastPreview = now;
      this.updatePreview();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Keeps the drawing/touch canvas exactly over the camera stage (the bars are outside it). */
  private alignCanvas() {
    const s = this.stage.getBoundingClientRect();
    const a = this.el.getBoundingClientRect();
    Object.assign(this.canvas.style, {
      left: `${s.left - a.left}px`,
      top: `${s.top - a.top}px`,
      width: `${s.width}px`,
      height: `${s.height}px`,
    });
  }

  private draw() {
    this.alignCanvas();
    const ctx = fitCanvas(this.canvas);
    const geom = this.geometry();
    const n = this.corners.length;
    const pts = this.corners.map((c) => this.mapper.toLocal(c));

    if (n >= 2) {
      ctx.save();
      ctx.strokeStyle = n === 4 ? (geom ? '#3ddc97' : '#ff5d5d') : '#ffd166';
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (n === 4) ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
    if (geom) {
      strokePoly(ctx, geom.roiQuad(this.collectorRoi).map((p) => this.mapper.toLocal(p)), '#4cc9f0', 2, [6, 4]);
      strokePoly(ctx, geom.roiQuad(this.titleRoi).map((p) => this.mapper.toLocal(p)), '#f72585', 2, [6, 4]);
    }
    pts.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, this.drag?.idx === i ? 14 : 10, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,209,102,0.25)';
      ctx.fill();
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.font = '600 12px system-ui';
      ctx.fillStyle = '#ffd166';
      ctx.fillText(String(i + 1), p.x + 13, p.y - 13);
    });

    this.hint.textContent =
      n < 4
        ? n === 0
          ? 'Press Auto to find the card, or tap its top-left corner (title side = top).'
          : `Tap the card's ${LABELS[n].toLowerCase()} corner (${n + 1}/4). Top = title side.`
        : geom
          ? 'Drag points to fine-tune.'
          : 'Corners must form a convex card shape in order TL → TR → BR → BL. Reset and try again.';
    this.saveBtn.disabled = !geom;

    // Magnifier while dragging
    if (this.drag) {
      const c = this.corners[this.drag.idx];
      const lc = this.loupe.getContext('2d')!;
      const src = 40; // video px radius
      lc.save();
      lc.clearRect(0, 0, 260, 260);
      lc.beginPath();
      lc.arc(130, 130, 128, 0, Math.PI * 2);
      lc.clip();
      lc.fillStyle = '#000';
      lc.fillRect(0, 0, 260, 260);
      lc.imageSmoothingEnabled = false;
      lc.drawImage(this.camera.video, c.x - src, c.y - src, src * 2, src * 2, 0, 0, 260, 260);
      lc.strokeStyle = '#ffd166';
      lc.lineWidth = 1;
      lc.beginPath();
      lc.moveTo(130, 0);
      lc.lineTo(130, 260);
      lc.moveTo(0, 130);
      lc.lineTo(260, 130);
      lc.stroke();
      lc.restore();
      this.loupe.classList.add('on');
      // keep the loupe on the opposite side of the finger
      const local = this.mapper.toLocal(c);
      this.loupe.classList.toggle('right', local.x < this.canvas.clientWidth / 2);
    } else this.loupe.classList.remove('on');
  }

  private updatePreview() {
    const geom = this.geometry();
    if (!geom) {
      this.qualityBox.replaceChildren(h('p', { class: 'muted' }, 'Quality appears once all four corners are placed.'));
      this.miniQuality.textContent = '';
      return;
    }
    this.grabber.grab(this.camera.video);
    const cb = geom.roiBox(this.collectorRoi);
    const region = this.grabber.region(cb.x, cb.y, cb.w, cb.h);
    const crop = geom.warpForOcr(region, this.collectorRoi);
    drawGray(this.collectorPreview, normalizeForOcr(crop).img);
    const tb = geom.roiBox(this.titleRoi);
    const tregion = this.grabber.region(tb.x, tb.y, tb.w, tb.h);
    drawGray(this.titlePreview, normalizeForOcr(geom.warpForOcr(tregion, this.titleRoi)).img);
    const q: Quality = geom.quality(region, this.collectorRoi);
    this.qualityBox.replaceChildren(qualityView(q, true));
    this.miniQuality.textContent = `Quality: ${q.overall === 'good' ? 'Good' : q.overall === 'ok' ? 'OK' : 'Poor'}`;
    this.miniQuality.className = `mini-q ${q.overall}`;
  }
}
