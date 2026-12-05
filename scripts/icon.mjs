// Draws Mox (the app icon) and writes every icon file.
//
//   node scripts/icon.mjs            # SVG sources + all PNGs
//   node scripts/icon.mjs --preview <dir>  # only preview PNGs (foil at 1024/180/64/32 px, light), into <dir>
//
// Mox is one solid shape (see assets/mox/README.md): parts are separated by negative-space gaps, drawn here
// as an SVG mask (white = shape, black = gap). The PNGs are rendered with the preinstalled Chromium and
// flattened to RGB with ImageMagick where the icon must not have an alpha channel.
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAP = 16; // width of the negative-space gaps, in the 1024 drawing

const f = (n) => Math.round(n * 10) / 10;

const TAIL = { cx: 600, cy: 520, a0: 24, a1: 110, ri: 300, base: 58, tip: 18 };
const rad = (d) => (d * Math.PI) / 180;

/** Point on the tail at t (0 = base, 1 = tip): its inner and outer edge. */
function tailAt(t) {
  const { cx, cy, a0, a1, ri, base, tip } = TAIL;
  const a = rad(a0 + (a1 - a0) * t);
  // grows out of the body at the base, then tapers toward the tip
  const grow = Math.min(1, t / 0.14);
  const thick = (tip + (base - tip) * Math.pow(1 - t, 1.1)) * (grow * grow * (3 - 2 * grow));
  const rIn = ri - 60 * (1 - grow) * (1 - grow); // the base starts inside the body
  const ro = rIn + thick;
  return { inner: [cx + rIn * Math.cos(a), cy + rIn * Math.sin(a)], outer: [cx + ro * Math.cos(a), cy + ro * Math.sin(a)] };
}

const poly = (pts, close) => 'M' + pts.map(([x, y]) => `${f(x)},${f(y)}`).join('L') + (close ? 'Z' : '');
const N = 160;
const tailPts = Array.from({ length: N + 1 }, (_, i) => tailAt(i / N));
/** The tail: a smooth tapering arc under the body. */
const tailPath = () => poly([...tailPts.map((p) => p.outer), ...tailPts.map((p) => p.inner).reverse()], true);
/** The inner edge of the tail (where it lies over the body), stroked to cut a gap. */
const tailInnerEdge = () => poly(tailPts.map((p) => p.inner), false);
/** The arrow-heart at the end of the tail, turned along the tail. */
function tailTip() {
  const { cx, cy, a1, ri, tip } = TAIL;
  const a = rad(a1);
  const r = ri + tip / 2;
  const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
  const dir = (Math.atan2(Math.cos(a), -Math.sin(a)) * 180) / Math.PI; // the tail's direction at the tip
  const heart = 'M64,0C46,10 30,28 14,31C-2,34 -10,22 -5,12C-2,6 -2,-6 -5,-12C-10,-22 -2,-34 14,-31C30,-28 46,-10 64,0Z';
  return `<path d="${heart}" transform="translate(${f(x)},${f(y)}) rotate(${f(dir)}) scale(1.25)"`;
}

/** Mask content: the whole silhouette of Mox in a 1024 × 1024 box. */
function maskBody() {
  const W = 'fill="#fff"', K = 'fill="#000"';
  const gap = (w = GAP * 2) => `fill="none" stroke="#000" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
  const head = 'M370,330C480,330 568,392 568,492C568,592 480,660 370,660C260,660 172,592 172,492C172,392 260,330 370,330Z';
  const earL = 'M180,436C176,380 184,326 202,284C232,296 256,318 274,350Z';
  const earR = 'M560,436C564,380 556,326 538,284C508,296 484,318 466,350Z';
  const hornL = 'M282,352C268,304 286,262 334,236C318,272 316,306 328,344Z';
  const hornR = 'M458,352C472,304 454,262 406,236C422,272 424,306 412,344Z';
  const wing =
    'M530,470C540,380 640,300 822,286C800,318 788,346 786,374C760,360 728,368 716,394C692,382 660,392 648,420C630,414 604,424 596,448Z';
  const body = 'M612,452C760,452 852,540 852,640C852,736 772,786 660,786L560,786C500,786 470,760 470,710C470,600 500,452 612,452Z';
  const haunch = 'M610,730C610,660 650,624 702,624C756,624 790,664 790,716';
  const pawL = 'M226,690C226,662 256,646 300,646C350,646 372,664 372,690C372,716 350,730 300,730C256,730 226,716 226,690Z';
  const pawR = 'M368,700C368,672 398,656 442,656C492,656 514,674 514,700C514,726 492,740 442,740C398,740 368,726 368,700Z';
  return [
    `<path d="${wing}" ${W}/>`,
    `<path d="${body}" ${gap()}/>`,
    `<path d="${body}" ${W}/>`,
    `<path d="${haunch}" ${gap(GAP)}/>`,
    `<path d="${tailInnerEdge()}" ${gap()}/>`,
    `${tailTip()} ${gap()}/>`,
    `<path d="${tailPath()}" ${W}/>`,
    `${tailTip()} ${W}/>`,
    `<path d="${pawR}" ${gap()}/>`,
    `<path d="${pawR}" ${W}/>`,
    `<path d="${pawL}" ${gap()}/>`,
    `<path d="${pawL}" ${W}/>`,
    `<path d="${head}" ${gap()}/>`,
    `<path d="${earL}" ${W}/><path d="${earR}" ${W}/>`,
    `<path d="${hornL}" ${W}/><path d="${hornR}" ${W}/>`,
    `<path d="${head}" ${W}/>`,
    // face: sleepy closed eyes, a tiny nose and an ω smile
    `<path d="M258,500Q296,530 334,500" ${gap(GAP)}/>`,
    `<path d="M406,500Q444,530 482,500" ${gap(GAP)}/>`,
    `<path d="M356,548L384,548L370,566Z" ${K} stroke="#000" stroke-width="8" stroke-linejoin="round"/>`,
    `<path d="M344,582Q357,600 370,582Q383,600 396,582" ${gap(10)}/>`,
  ].join('\n');
}

// Bounding box of the shape in the drawing (used to fit it into each icon). Measure again after changing the shape.
const BOX = { x: 172, y: 236, w: 716, h: 611 };

const FOIL_STOPS = `<stop offset="0" stop-color="#f27ac8"/><stop offset="0.14" stop-color="#a57cff"/>
<stop offset="0.28" stop-color="#5cbcff"/><stop offset="0.42" stop-color="#5fe8bd"/>
<stop offset="0.56" stop-color="#fbe36e"/><stop offset="0.70" stop-color="#ffa877"/>
<stop offset="0.84" stop-color="#f27ac8"/><stop offset="1" stop-color="#7f95ff"/>`;
const SHEEN_STOPS = `<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.08" stop-color="#fff" stop-opacity="0.5"/>
<stop offset="0.14" stop-color="#fff" stop-opacity="0"/><stop offset="0.30" stop-color="#5a4a8a" stop-opacity="0.16"/>
<stop offset="0.45" stop-color="#fff" stop-opacity="0"/><stop offset="0.55" stop-color="#fff" stop-opacity="0.36"/>
<stop offset="0.62" stop-color="#fff" stop-opacity="0"/><stop offset="0.80" stop-color="#5a4a8a" stop-opacity="0.14"/>
<stop offset="1" stop-color="#fff" stop-opacity="0"/>`;

/**
 * One SVG file. `fill` is 'foil' or a colour; `bg` is null (transparent), 'foil' (dark violet) or a colour;
 * `scale` is the shape's width as a share of the canvas; `height` defaults to a square.
 */
function svg({ size, height = size, fill, bg, scale, glow = false, nudge = 0.01 }) {
  const k = (size * scale) / BOX.w;
  const tx = (size - BOX.w * k) / 2 - BOX.x * k;
  const ty = (height - BOX.h * k) / 2 - BOX.y * k + size * nudge;
  const g = `translate(${f(tx)},${f(ty)}) scale(${(k).toFixed(5)})`;
  const defs = [
    `<mask id="mox" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#000"/>\n${maskBody()}\n</mask>`,
  ];
  if (fill === 'foil') {
    defs.push(`<linearGradient id="foil" gradientUnits="userSpaceOnUse" x1="${BOX.x}" y1="${BOX.y}" x2="${BOX.x + BOX.w}" y2="${BOX.y + BOX.h}">\n${FOIL_STOPS}\n</linearGradient>`);
    defs.push(`<linearGradient id="sheen" gradientUnits="userSpaceOnUse" x1="${BOX.x + BOX.w}" y1="${BOX.y}" x2="${BOX.x}" y2="${BOX.y + BOX.h}" spreadMethod="repeat">\n${SHEEN_STOPS}\n</linearGradient>`);
  }
  if (glow) defs.push(`<filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${f(14 / k)}"/></filter>`);
  if (bg === 'foil') defs.push('<radialGradient id="bg" cx="50%" cy="42%" r="75%"><stop offset="0" stop-color="#2c2448"/><stop offset="1" stop-color="#0b0912"/></radialGradient>');
  const paint = fill === 'foil' ? 'url(#foil)' : fill;
  const rect = (p) => `<rect width="1024" height="1024" fill="${p}" mask="url(#mox)"/>`;
  const body = [];
  if (bg) body.push(`<rect width="${size}" height="${size}" fill="${bg === 'foil' ? 'url(#bg)' : bg}"/>`);
  body.push(`<g transform="${g}">`);
  if (glow) body.push(`<g opacity="0.35" filter="url(#glow)">${rect(paint)}</g>`);
  body.push(rect(paint));
  if (fill === 'foil') body.push(rect('url(#sheen)'));
  body.push('</g>');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${height}" viewBox="0 0 ${size} ${height}">\n<defs>\n${defs.join('\n')}\n</defs>\n${body.join('\n')}\n</svg>\n`;
}

const icon = 'assets/icon';
const variants = {
  // the marks are cropped to the shape, with a small margin
  mark: { size: 1024, height: Math.round((1024 * 0.96 * BOX.h) / BOX.w + 1024 * 0.04), fill: '#111', bg: null, scale: 0.96, nudge: 0 },
  'mark-foil': { size: 1024, height: Math.round((1024 * 0.96 * BOX.h) / BOX.w + 1024 * 0.04), fill: 'foil', bg: null, scale: 0.96, nudge: 0 },
  'app-icon-foil': { size: 1024, fill: 'foil', bg: 'foil', scale: 0.78, glow: true },
  'app-icon-foil-maskable': { size: 1024, fill: 'foil', bg: 'foil', scale: 0.6, glow: true },
  'app-icon-light': { size: 1024, fill: '#111', bg: '#f5f5f2', scale: 0.78 },
  'app-icon-dark': { size: 1024, fill: '#f5f5f2', bg: '#000', scale: 0.78 },
};

async function render(page, svgText, out, px, { flatten }) {
  const [w, h] = svgText.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
  const ph = Math.round((px * h) / w);
  await page.setViewportSize({ width: px, height: ph });
  const sized = svgText.replace(/width="\d+" height="\d+"/, `width="${px}" height="${ph}"`);
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: px, height: ph } });
  if (flatten) execFileSync('convert', [out, '-background', 'black', '-alpha', 'remove', '-alpha', 'off', 'PNG24:' + out]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
const svgs = Object.fromEntries(Object.entries(variants).map(([name, v]) => [name, svg(v)]));

if (process.argv.includes('--preview')) {
  const dir = process.argv[process.argv.indexOf('--preview') + 1];
  if (!dir) throw new Error('usage: node scripts/icon.mjs --preview <dir>');
  mkdirSync(dir, { recursive: true });
  for (const px of [1024, 180, 64, 32]) {
    await render(page, svgs['app-icon-foil'], join(dir, `foil-${px}.png`), px, { flatten: true });
  }
  await render(page, svgs['app-icon-light'], join(dir, 'light-1024.png'), 1024, { flatten: true });
} else {
  for (const [name, text] of Object.entries(svgs)) {
    writeFileSync(join(root, icon, `${name}.svg`), text);
    await render(page, text, join(root, icon, `${name}.png`), 1024, { flatten: name.startsWith('app-icon') });
  }
  const foil = svgs['app-icon-foil'];
  const outs = [
    ['assets/icon-1024.png', 1024],
    ['ios/Cardfall/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png', 1024],
    ['public/icon-512.png', 512],
    ['public/icon-192.png', 192],
    ['public/apple-touch-icon.png', 180],
    ['public/favicon-32.png', 32],
  ];
  for (const [out, px] of outs) await render(page, foil, join(root, out), px, { flatten: true });
  await render(page, svgs['app-icon-foil-maskable'], join(root, 'public/icon-maskable-512.png'), 512, { flatten: true });
}
await browser.close();
