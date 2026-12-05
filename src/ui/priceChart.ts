// Price history chart: one site (one currency, one axis), 2px line over a faint area, recessive grid,
// touch/hover crosshair with the price of that day.

import { addDays } from '../prices';
import { formatMoney, type Currency } from '../inventory';

const NS = 'http://www.w3.org/2000/svg';
const W = 340;
const H = 168;
const L = 40;
const R = 10;
const T = 10;
const B = 22;

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text != null) el.textContent = text;
  return el;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;

/** About `count` round tick values covering [min, max]. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Chart of daily prices (`values[0]` is the price on `from`; null = no price that day). */
export function priceChart(values: (number | null)[], from: string, currency: Currency): SVGSVGElement {
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'price-chart', role: 'img' });
  const known = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (!known.length) return svg;
  const lo = Math.min(...known.map((p) => p[1]));
  const hi = Math.max(...known.map((p) => p[1]));
  const pad = Math.max((hi - lo) * 0.12, hi * 0.02, 0.01);
  const min = Math.max(0, lo - pad);
  const max = hi + pad;
  const n = values.length;
  const x = (i: number) => L + (n > 1 ? (i * (W - L - R)) / (n - 1) : (W - L - R) / 2);
  const y = (v: number) => T + ((max - v) * (H - T - B)) / (max - min);
  const label = (v: number) => (max - min < 1 ? v.toFixed(2) : max - min < 10 ? v.toFixed(1) : v.toFixed(0));

  for (const t of niceTicks(min, max)) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'grid' }));
    svg.append(s('text', { x: L - 6, y: y(t) + 3, 'text-anchor': 'end' }, label(t)));
  }
  const mid = Math.floor((n - 1) / 2);
  svg.append(s('text', { x: L, y: H - 6 }, shortDate(from)));
  if (n > 2) svg.append(s('text', { x: x(mid), y: H - 6, 'text-anchor': 'middle' }, shortDate(addDays(from, mid))));
  if (n > 1) svg.append(s('text', { x: W - R, y: H - 6, 'text-anchor': 'end' }, shortDate(addDays(from, n - 1))));

  const d = known.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const [i0] = known[0];
  const [iN, vN] = known[known.length - 1];
  svg.append(s('path', { d: `${d} L${x(iN).toFixed(1)} ${H - B} L${x(i0).toFixed(1)} ${H - B} Z`, class: 'area' }));
  svg.append(s('path', { d, class: 'line' }));
  svg.append(s('circle', { cx: x(iN), cy: y(vN), r: 4, class: 'dot' }));

  // Crosshair + tooltip for the day under the finger / pointer.
  const hover = s('g', { class: 'hover', visibility: 'hidden' });
  const rule = s('line', { y1: T, y2: H - B, class: 'rule' });
  const dot = s('circle', { r: 4.5, class: 'dot' });
  const box = s('rect', { width: 64, height: 30, rx: 6, class: 'tip' });
  const price = s('text', { 'text-anchor': 'middle', class: 'tip-price' });
  const day = s('text', { 'text-anchor': 'middle' });
  hover.append(rule, dot, box, price, day);
  svg.append(hover);
  const show = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = known[0];
    for (const p of known) if (Math.abs(x(p[0]) - px) < Math.abs(x(best[0]) - px)) best = p;
    const [i, v] = best;
    const cx = x(i);
    rule.setAttribute('x1', String(cx));
    rule.setAttribute('x2', String(cx));
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', String(y(v)));
    const bx = Math.min(Math.max(cx - 32, L), W - R - 64);
    box.setAttribute('x', String(bx));
    box.setAttribute('y', String(T));
    price.setAttribute('x', String(bx + 32));
    price.setAttribute('y', String(T + 13));
    price.textContent = formatMoney(v, currency);
    day.setAttribute('x', String(bx + 32));
    day.setAttribute('y', String(T + 25));
    day.textContent = shortDate(addDays(from, i));
    hover.setAttribute('visibility', 'visible');
  };
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerleave', () => hover.setAttribute('visibility', 'hidden'));
  return svg;
}
