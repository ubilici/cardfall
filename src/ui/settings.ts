import { Camera } from '../camera';
import { playTier, unlockAudio, type PriceTier } from '../sound';
import { CONDITIONS, STATUS_LABEL, STATUSES, type Condition, type CopyStatus } from '../inventory';
import { saveSettings, type Sensitivity, type Settings } from '../store';
import { creditLine } from './credit';
import { h } from './dom';

export class SettingsView {
  readonly el: HTMLElement;
  private body = h('div', { class: 'settings-body' });
  /** Live camera picture next to the zoom slider (the scanner view is covered by this panel). */
  private preview = h('video', { class: 'cam-preview', muted: true, playsInline: true, autoplay: true });

  constructor(
    private settings: Settings,
    private camera: Camera,
    private onChange: (s: Settings, cameraChanged: boolean) => void,
    onClose: () => void,
    private onOpenLog: () => void,
    private onZoom: (zoom: number) => void,
  ) {
    this.el = h(
      'section',
      { class: 'panel settings-panel', hidden: true },
      h('div', { class: 'panel-head' }, h('div', { class: 'sheet-title' }, 'Settings'), h('button', { onclick: onClose }, 'Close')),
      this.body,
    );
  }

  async show() {
    this.el.hidden = false;
    const cams = await Camera.listCameras().catch(() => []);
    const s = this.settings;
    const update = (patch: Partial<Settings>, cameraChanged = false) => {
      Object.assign(s, patch);
      saveSettings(s);
      this.onChange(s, cameraChanged);
    };
    const select = <T extends string | number>(value: T, options: [T, string][], on: (v: T) => void) =>
      h(
        'select',
        { onchange: (e: Event) => on(options[(e.target as HTMLSelectElement).selectedIndex][0]) },
        ...options.map(([v, label]) => h('option', { selected: v === value }, label)),
      );

    this.body.replaceChildren(
      h('h3', {}, 'Camera'),
      h(
        'label',
        { class: 'field' },
        'Camera',
        select(
          s.deviceId ?? '',
          [['', 'Default back camera'] as [string, string], ...cams.map((c, i) => [c.deviceId, c.label || `Camera ${i + 1}`] as [string, string])],
          (v) => update({ deviceId: v || undefined }, true),
        ),
      ),
      this.camera.label ? h('p', { class: 'muted small' }, `In use: ${this.camera.label}`) : '',
      this.zoomControl(),
      h('h3', {}, 'New scans'),
      h(
        'label',
        { class: 'field' },
        'Status of scanned copies',
        select<CopyStatus>(
          s.defaultStatus,
          STATUSES.map((st) => [st, STATUS_LABEL[st]] as [CopyStatus, string]),
          (v) => update({ defaultStatus: v }),
        ),
      ),
      h(
        'label',
        { class: 'field' },
        'Condition',
        select<Condition>(
          s.defaultCondition,
          CONDITIONS.map((c) => [c, c] as [Condition, string]),
          (v) => update({ defaultCondition: v }),
        ),
      ),
      h(
        'label',
        { class: 'check' },
        h('input', { type: 'checkbox', checked: s.detectFoil, onchange: (e: Event) => update({ detectFoil: (e.target as HTMLInputElement).checked }) }),
        'Detect foil from the ★ next to the set code (off = always non-foil)',
      ),
      h('h3', {}, 'Sound'),
      h(
        'label',
        { class: 'check' },
        h('input', { type: 'checkbox', checked: s.sound, onchange: (e: Event) => update({ sound: (e.target as HTMLInputElement).checked }) }),
        'Price sounds',
      ),
      h(
        'label',
        { class: 'field' },
        `Volume: ${Math.round(s.volume * 100)}%`,
        h('input', {
          type: 'range',
          min: 0,
          max: 1,
          step: 0.05,
          value: s.volume,
          onchange: (e: Event) => {
            update({ volume: +(e.target as HTMLInputElement).value });
            this.show();
          },
        }),
      ),
      h(
        'div',
        { class: 'row' },
        ...(
          [
            ['coin', 'Coin  < 1'],
            ['cash', 'Cash  1–10'],
            ['jackpot', 'Jackpot  > 10'],
            ['none', 'No price'],
          ] as [PriceTier, string][]
        ).map(([tier, label]) => h('button', { class: 'small', onclick: () => (unlockAudio(), playTier(tier)) }, label)),
      ),
      h('h3', {}, 'Review'),
      h(
        'label',
        { class: 'field' },
        `Review window: ${(s.reviewMs / 1000).toFixed(1)} s`,
        h('input', {
          type: 'range',
          min: 500,
          max: 5000,
          step: 250,
          value: s.reviewMs,
          onchange: (e: Event) => {
            update({ reviewMs: +(e.target as HTMLInputElement).value });
            this.show();
          },
        }),
      ),
      h(
        'label',
        { class: 'check switch-row' },
        h('span', { class: 'switch-text' }, h('b', {}, 'Advanced'), h('span', { class: 'muted small' }, 'Scan log, detection tuning and debug tools')),
        h('input', {
          type: 'checkbox',
          class: 'switch',
          checked: s.advanced,
          onchange: (e: Event) => {
            update({ advanced: (e.target as HTMLInputElement).checked });
            this.show();
          },
        }),
      ),
      s.advanced
        ? h(
            'div',
            { class: 'advanced-box' },
            h('h3', {}, 'Scan log'),
            h('p', { class: 'muted small' }, 'Every capture with OCR text, crops and the decision trail; export the debug JSON from there.'),
            h('button', { class: 'wide', onclick: () => this.onOpenLog() }, 'Open scan log'),
            h('h3', {}, 'Camera'),
            h('p', { class: 'muted small' }, `Stream: ${this.camera.width}×${this.camera.height}`),
            h(
              'label',
              { class: 'field' },
              'Resolution',
              select(
                s.resolution,
                [
                  [1080, '1080p (fast)'],
                  [1440, '1440p'],
                  [2160, '4K (sharpest text, slower)'],
                ],
                (v) => update({ resolution: v }, true),
              ),
            ),
            h('p', { class: 'muted small' }, 'Switching camera or resolution may shift the picture — recalibrate if the boxes no longer line up.'),
            h('h3', {}, 'Motion detection'),
            h(
              'label',
              { class: 'field' },
              'Sensitivity',
              select<Sensitivity>(
                s.sensitivity,
                [
                  ['low', 'Low (ignore small movement)'],
                  ['medium', 'Medium'],
                  ['high', 'High'],
                ],
                (v) => update({ sensitivity: v }),
              ),
            ),
            h(
              'label',
              { class: 'field' },
              `Still time before capture: ${s.stableMs} ms`,
              h('input', {
                type: 'range',
                min: 150,
                max: 1000,
                step: 50,
                value: s.stableMs,
                onchange: (e: Event) => {
                  update({ stableMs: +(e.target as HTMLInputElement).value });
                  this.show();
                },
              }),
            ),
            h('h3', {}, 'Debug'),
            h(
              'label',
              { class: 'check' },
              h('input', { type: 'checkbox', checked: s.showDebug, onchange: (e: Event) => update({ showDebug: (e.target as HTMLInputElement).checked }) }),
              'Show OCR debug info in the review window',
            ),
            h('p', { class: 'muted small' }, 'Read regions and measurements: Calibrate → Details.'),
          )
        : '',
      h('footer', { class: 'credit' }, creditLine(), s.advanced ? h('div', { class: 'build' }, `build ${__APP_VERSION__}`) : ''),
    );
  }

  hide() {
    this.el.hidden = true;
    this.preview.srcObject = null;
  }

  private zoomControl(): Node | string {
    const z = this.camera.caps.zoom;
    if (!this.camera.stream) return '';
    if (!z) return h('p', { class: 'muted small' }, 'This camera has no zoom in the browser. For a closer picture try another camera above, or Calibrate → Best camera.');
    this.preview.srcObject = this.camera.stream;
    void this.preview.play().catch(() => undefined);
    const max = Math.min(z.max, 5);
    const now = Math.min(max, Math.max(z.min, this.camera.zoom ?? z.min));
    const out = h('span', { class: 'val' }, `${now.toFixed(1)}×`);
    const input = h('input', {
      type: 'range',
      min: z.min,
      max,
      step: z.step,
      value: now,
      oninput: () => {
        out.textContent = `${(+input.value).toFixed(1)}×`;
        this.onZoom(+input.value);
      },
    });
    return h(
      'div',
      { class: 'zoom-box' },
      this.preview,
      h('label', { class: 'slider' }, h('span', {}, 'Zoom'), input, out),
      h('p', { class: 'muted small' }, 'The scanning zone follows the zoom. Check it with Calibrate if the boxes drift.'),
    );
  }
}
