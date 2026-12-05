// Builds tuning/synthetic.json: a stripped debug export of rendered collector-line crops (light text on a dark
// border at 24 px/mm, like the app's crops) with blur, noise, low contrast, glare and tilt. Used by the
// Vision-vs-Tesseract comparison until real-card exports are available. Needs Playwright's Chromium.
//
//   node scripts/make-synthetic-fixture.mjs [tuning/synthetic.json]

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const out = process.argv[2] ?? 'tuning/synthetic.json';
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
}

// Collector ROI 0.035–0.5 × 0.912–0.985 of a 63 × 88 mm card at 24 px/mm.
const W = Math.round(0.465 * 63 * 24);
const H = Math.round(0.073 * 88 * 24);

/** [id, line 1, set, separator, finish, truth set, truth number, look] */
const cards = [
  ['dom-168', '0168 C', 'DOM', '•', 'nonfoil', 'dom', '168', {}],
  ['dom-1-foil', '0001 M', 'DOM', '★', 'foil', 'dom', '1', {}],
  ['m21-100', '100/274 C', 'M21', '•', 'nonfoil', 'm21', '100', { blur: 1 }],
  ['eld-50-foil', '0050 U', 'ELD', '★', 'foil', 'eld', '50', { blur: 1 }],
  ['mh2-200', '0200 R', 'MH2', '•', 'nonfoil', 'mh2', '200', { noise: 25 }],
  ['neo-75-foil', '0075 C', 'NEO', '★', 'foil', 'neo', '75', { noise: 25 }],
  ['plst-m21-123', '0123 R', 'M21', '•', 'nonfoil', 'plst', 'M21-123', {}],
  ['one-287', '0287 U', 'ONE', '•', 'nonfoil', 'one', '287', { blur: 1.6 }],
  ['woe-12-foil', '0012 C', 'WOE', '★', 'foil', 'woe', '12', { blur: 1.6 }],
  ['lci-245', '0245 R', 'LCI', '•', 'nonfoil', 'lci', '245', { contrast: 0.45 }],
  ['mkm-99', '0099 C', 'MKM', '•', 'nonfoil', 'mkm', '99', { blur: 2.2, noise: 15 }],
  ['otj-33-foil', '0033 M', 'OTJ', '★', 'foil', 'otj', '33', { contrast: 0.45 }],
  ['blb-150', '0150 U', 'BLB', '•', 'nonfoil', 'blb', '150', { glare: true }],
  ['dsk-7-foil', '0007 R', 'DSK', '★', 'foil', 'dsk', '7', { tilt: 1.5, size: 0.85 }],
  ['fdn-210', '0210 C', 'FDN', '•', 'nonfoil', 'fdn', '210', { tilt: -1.2 }],
  ['khm-88-foil', '0088 U', 'KHM', '★', 'foil', 'khm', '88', { blur: 2.2, noise: 15 }],
  ['empty', '', '', '', 'nonfoil', undefined, undefined, { noise: 20 }],
];

function html([, l1, set, sep, , , , o]) {
  const size = 40 * (o.size ?? 1);
  const fg = o.contrast ? `rgb(${Math.round(40 + 200 * o.contrast)},${Math.round(40 + 200 * o.contrast)},${Math.round(40 + 200 * o.contrast)})` : '#eee';
  const text = l1
    ? `<div style="position:absolute;left:18px;top:14px">${l1}</div>
       <div style="position:absolute;left:18px;top:${14 + size * 1.45}px">${set} ${sep} EN &nbsp;<span style="font-weight:400">A. Artist</span></div>`
    : '';
  return `<!doctype html><html><body style="margin:0">
  <div id="c" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:#1c1c1e;color:${fg};
    font:700 ${size}px 'DejaVu Sans Mono',monospace;letter-spacing:1px">
    <div style="position:absolute;inset:0;transform:rotate(${o.tilt ?? 0}deg);filter:blur(${o.blur ?? 0.4}px)">${text}</div>
    ${o.glare ? '<div style="position:absolute;left:35%;top:-30%;width:45%;height:160%;background:radial-gradient(closest-side,rgba(255,255,255,.55),rgba(255,255,255,0))"></div>' : ''}
    <canvas id="n" width="${W}" height="${H}" style="position:absolute;inset:0"></canvas>
  </div></body></html>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const entries = [];
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (const c of cards) {
  const [id, , , , finish, set, number, o] = c;
  await page.setContent(html(c));
  await page.evaluate(
    ([amount, noise]) => {
      if (!amount) return;
      const cv = document.getElementById('n');
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(cv.width, cv.height);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = noise[(i / 4) % noise.length] > 0.5 ? 255 : 0;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = Math.round(Math.abs(noise[(i / 4 + 7) % noise.length] - 0.5) * 2 * amount);
      }
      ctx.putImageData(img, 0, 0);
    },
    [o.noise ?? 0, Array.from({ length: 4099 }, rand)],
  );
  // Gray PNG of the element, as the apps store it (they only read one channel).
  const png = await page.locator('#c').screenshot({ type: 'png' });
  const gray = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.round(0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2]);
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    }
    ctx.putImageData(d, 0, 0);
    return cv.toDataURL('image/png');
  }, png.toString('base64'));
  entries.push({
    id,
    status: set ? 'matched' : 'failed',
    ...(set ? { card: { set, number, name: 'Synthetic card' } } : {}),
    finish,
    crops: { collector: gray },
  });
}
await browser.close();
writeFileSync(out, JSON.stringify({ app: 'cardfall', stripped: true, synthetic: true, entries }, null, 1) + '\n');
console.log(`${entries.length} synthetic crops (${W}×${H}) → ${out}`);
