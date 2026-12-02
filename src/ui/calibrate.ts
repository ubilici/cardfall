// Calibration: tap the card's four corners on the live view (TL → TR → BR → BL, title side = top),
// fine-tune by dragging (relative drag + magnifier), check the rectified ROIs and their quality.

import type { Camera } from '../camera';
import { FrameGrabber } from '../camera';
import { isConvexQuad, type CardRect, type Point } from '../geometry';
import { drawGray, normalizeForOcr, type Quality } from '../imageproc';
import { CardGeometry } from '../recognize';
import { DEFAULT_COLLECTOR_ROI, DEFAULT_TITLE_ROI, type Calibration } from '../store';
import { clear, h } from './dom';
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
  private expanded = false;
  private zoomRow: HTMLElement;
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
  onCancel: () => void = () => {};

  constructor(
    private camera: Camera,
    stage: HTMLElement,
  ) {
    this.mapper = new VideoMapper(camera.video, stage);
    this.canvas = h('canvas', { class: 'calib-canvas' });
    this.loupe = h('canvas', { class: 'loupe', width: 260, height: 260 });
    this.hint = h('div', { class: 'calib-hint' });
    this.qualityBox = h('div', { class: 'quality-detail' });
    this.saveBtn = h('button', { class: 'primary', onclick: () => this.save() }, 'Save');
    this.zoomRow = h('div', { class: 'row' });

    this.miniQuality = h('span', { class: 'mini-q' });
    this.detailsBtn = h('button', { class: 'small', onclick: () => this.setExpanded(!this.expanded) }, 'Details ▴');
    const details = h(
      'div',
      { class: 'calib-details' },
      h('div', { class: 'roi-label' }, 'Collector info (set code / number) — what OCR will read:'),
      this.collectorPreview,
      h('div', { class: 'roi-label' }, 'Title line (fallback):'),
      this.titlePreview,
      this.qualityBox,
      this.zoomRow,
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
      h('div', { class: 'calib-bar' }, this.hint, this.detailsBtn),
      details,
      h(
        'div',
        { class: 'row buttons' },
        this.miniQuality,
        h('button', { onclick: () => this.reset() }, 'Reset'),
        h('button', { onclick: () => this.close(true) }, 'Cancel'),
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

  private buildZoom(saved?: number) {
    clear(this.zoomRow);
    const z = this.camera.caps.zoom;
    if (!z) return;
    if (saved) this.camera.setZoom(saved).catch(() => undefined);
    const out = h('span', { class: 'val' }, (this.camera.zoom ?? z.min).toFixed(1) + '×');
    const input = h('input', {
      type: 'range',
      min: z.min,
      max: Math.min(z.max, 5),
      step: z.step,
      value: this.camera.zoom ?? z.min,
      oninput: () => {
        this.camera.setZoom(+input.value).catch(() => undefined);
        out.textContent = (+input.value).toFixed(1) + '×';
      },
    });
    this.zoomRow.append(h('label', { class: 'slider' }, h('span', {}, 'Zoom'), input, out));
    this.zoomRow.append(h('p', { class: 'muted' }, 'Changing zoom moves the card in the picture: re-place the corners afterwards.'));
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
      zoom: this.camera.zoom,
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
      if (this.corners.length === 4) setTimeout(() => this.setExpanded(true), 600);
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
    if (this.corners.length !== 4 || !isConvexQuad(this.corners)) return null;
    const vw = this.camera.width,
      vh = this.camera.height;
    try {
      return new CardGeometry(
        {
          version: 1,
          corners: this.corners.map((p) => ({ x: p.x / vw, y: p.y / vh })) as Calibration['corners'],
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

  private draw() {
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
        ? `Tap the card's ${LABELS[n].toLowerCase()} corner (${n + 1}/4). Top = title side.`
        : geom
          ? 'Drag points to fine-tune (half speed). Blue box = set code & number, pink = title.'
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
