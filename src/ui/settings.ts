import { Camera } from '../camera';
import { playTier, unlockAudio, type PriceTier } from '../sound';
import { CONDITIONS, SITES, STATUS_LABEL, STATUSES, type Condition, type CopyStatus } from '../inventory';
import { priceSites, saveSettings, type ScanMode, type Sensitivity, type Settings } from '../store';
import { priceMeta, refreshInventoryPrices, reloadPriceMeta, type PriceMeta } from '../prices';
import { creditLine } from './credit';
import { siteMark } from './sites';
import { h } from './dom';

export class SettingsView {
  readonly el: HTMLElement;
  private body = h('div', { class: 'settings-body' });

  constructor(
    private settings: Settings,
    private camera: Camera,
    private onChange: (s: Settings, cameraChanged: boolean) => void,
    onClose: () => void,
    private onOpenLog: () => void,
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
      h('h3', {}, 'Scan mode'),
      h(
        'label',
        { class: 'field' },
        'Mode',
        select<ScanMode>(
          s.scanMode,
          [
            ['drop', 'Card drop'],
            ['free', 'Free scan'],
          ],
          (v) => {
            update({ scanMode: v });
            this.show();
          },
        ),
      ),
      h(
        'p',
        { class: 'muted small' },
        s.scanMode === 'drop'
          ? 'The phone sits in the drop stand: cards are captured automatically as they land in the calibrated zone.'
          : 'Hold the phone over a card and tap it on the screen: the card is found and read. No calibration needed.',
      ),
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
      h('h3', {}, 'Price sources'),
      ...this.priceSources(s, update),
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
        { class: 'sound-grid' },
        ...(
          [
            ['coin', 'Coin', '< 1'],
            ['cash', 'Cash', '1–10'],
            ['jackpot', 'Jackpot', '> 10'],
            ['none', 'No price', '–'],
          ] as [PriceTier, string, string][]
        ).map(([tier, name, range]) =>
          h('button', { class: `sound-tile ${tier}`, 'aria-label': `Play ${name} sound`, onclick: () => (unlockAudio(), playTier(tier)) }, h('b', {}, name), h('span', {}, range)),
        ),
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
        h('span', { class: 'switch-text' }, h('b', {}, 'Advanced'), h('span', { class: 'muted small' }, 'Scan log, price data, detection tuning and debug tools')),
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
            this.priceData(),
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
      h(
        'footer',
        { class: 'credit' },
        h('img', { class: 'mox', src: `${import.meta.env.BASE_URL}mox-foil.png`, alt: 'Mox, the Cardfall mascot', width: 104, height: 89 }),
        creditLine(),
        s.advanced ? h('div', { class: 'build' }, `build ${__APP_VERSION__}`) : '',
      ),
    );
  }

  /** One switch per store: which prices are shown, counted in the totals and used for the sound. At least one stays on. */
  private priceSources(s: Settings, update: (patch: Partial<Settings>) => void): HTMLElement[] {
    const on = priceSites(s);
    return [
      ...SITES.map(({ id, name, currency }) => {
        const checked = on.includes(id);
        return h(
          'label',
          { class: 'check switch-row site-switch' },
          h('span', { class: 'switch-text' }, h('b', {}, siteMark(id), ' ', name), h('span', { class: 'muted small' }, `${currency} prices`)),
          h('input', {
            type: 'checkbox',
            class: 'switch',
            'data-site': id,
            checked,
            // The last store that is on cannot be switched off.
            disabled: checked && on.length === 1,
            onchange: (e: Event) => {
              const want = (e.target as HTMLInputElement).checked;
              update({ sites: SITES.map((x) => x.id).filter((x) => (x === id ? want : on.includes(x))) });
              this.show();
            },
          }),
        );
      }),
      h('p', { class: 'muted small' }, 'Stores whose prices are shown in the review and the inventory, counted in the totals and used for the price sound. Movers and the 7-day change need TCGplayer.'),
    ];
  }

  /** Advanced → Price data: which MTGJSON extract is in use, and a manual update. */
  private priceData(): HTMLElement {
    const info = h('div', { class: 'price-data' }, h('span', { class: 'muted small' }, 'Loading…'));
    const fill = (m: PriceMeta | null) => {
      info.replaceChildren(
        h('div', { class: 'kv' }, h('span', {}, 'MTGJSON prices of'), h('b', {}, m ? longDay(m.date) : 'unavailable')),
        m?.generatedAt ? h('div', { class: 'kv' }, h('span', {}, 'Published'), h('span', { class: 'muted' }, agoText(m.generatedAt))) : '',
        m ? h('div', { class: 'kv' }, h('span', {}, 'Printings'), h('span', { class: 'muted' }, m.count.toLocaleString('en-US'))) : '',
      );
    };
    void priceMeta().then(fill);
    const btn = h(
      'button',
      {
        class: 'wide',
        onclick: async () => {
          btn.disabled = true;
          btn.textContent = 'Updating…';
          const m = await reloadPriceMeta();
          if (m) {
            fill(m);
            const n = await refreshInventoryPrices(true);
            btn.textContent = n ? `Updated ${n} printing${n === 1 ? '' : 's'} · prices of ${longDay(m.date)}` : `Prices of ${longDay(m.date)} loaded`;
          } else {
            btn.textContent = 'Price server unreachable — try again';
          }
          btn.disabled = false;
        },
      },
      'Update now',
    );
    return h(
      'div',
      {},
      h('h3', {}, 'Price data'),
      info,
      btn,
      h(
        'p',
        { class: 'muted small' },
        'Cardmarket, TCGplayer and Card Kingdom prices and their 90-day history come from MTGJSON, which updates once a day; Cardfall republishes them every morning. Update now loads the newest copy and re-prices your whole inventory.',
      ),
    );
  }

  hide() {
    this.el.hidden = true;
  }
}

const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function agoText(iso: string): string {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!(min >= 0)) return '';
  if (min < 60) return `${min} min ago`;
  const hrs = Math.round(min / 60);
  return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
}
