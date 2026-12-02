import type { Level, Quality } from '../imageproc';
import { h } from './dom';

const HINTS: Record<keyof Quality['levels'], Record<Exclude<Level, 'good'>, string>> = {
  sharpness: { ok: 'Slightly soft focus.', bad: 'Blurry: check focus (lens too close?) and that the phone is steady.' },
  contrast: { ok: 'Contrast is low — more light helps.', bad: 'Too dark / flat: add light over the scanning zone.' },
  glare: { ok: 'Some glare on the text.', bad: 'Glare on the text: move or diffuse the light, avoid a direct reflection.' },
  resolution: { ok: 'Text is small in the picture.', bad: 'Text too small: higher resolution (Settings → Advanced), zoom, or lower the phone.' },
};

const NAMES: Record<keyof Quality['levels'], string> = {
  sharpness: 'Focus',
  contrast: 'Contrast',
  glare: 'Glare',
  resolution: 'Resolution',
};

/** Plain words for the problem chips shown outside Advanced mode. */
const PROBLEM: Record<keyof Quality['levels'], string> = {
  sharpness: 'Blurry',
  contrast: 'Too dark',
  glare: 'Glare',
  resolution: 'Text too small',
};

function value(k: keyof Quality['levels'], q: Quality): string {
  switch (k) {
    case 'sharpness':
      return q.sharpness.toFixed(2);
    case 'contrast':
      return String(q.contrast);
    case 'glare':
      return (q.glare * 100).toFixed(1) + '%';
    case 'resolution':
      return q.pxPerMm.toFixed(1) + ' px/mm';
  }
}

/** Compact chips (scan view; `problemsOnly` hides the good ones) or chips + hints (calibration). */
export function qualityView(q: Quality, detailed = false, problemsOnly = false): HTMLElement {
  const keys = (Object.keys(q.levels) as (keyof Quality['levels'])[]).filter((k) => !problemsOnly || q.levels[k] === 'bad');
  const chips = h(
    'div',
    { class: 'q-chips' },
    ...keys.map((k) =>
      problemsOnly
        ? h('span', { class: 'q-chip bad', title: HINTS[k].bad }, h('b', {}, PROBLEM[k]))
        : h('span', { class: `q-chip ${q.levels[k]}`, title: NAMES[k] }, h('b', {}, NAMES[k]), detailed ? ' ' + value(k, q) : ''),
    ),
  );
  if (!detailed) return chips;
  const hints = keys.filter((k) => q.levels[k] !== 'good').map((k) => h('li', {}, HINTS[k][q.levels[k] as Exclude<Level, 'good'>]));
  return h(
    'div',
    {},
    h('div', { class: `q-overall ${q.overall}` }, `Read quality: ${q.overall === 'good' ? 'Good' : q.overall === 'ok' ? 'OK' : 'Poor'}`),
    chips,
    hints.length ? h('ul', { class: 'q-hints' }, ...hints) : null,
  );
}
