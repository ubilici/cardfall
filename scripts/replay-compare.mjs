// Puts the web replay (Tesseract, scripts/replay.mjs --json) next to the iOS replay (Apple Vision,
// cardfall-replay --json) of the same export: accuracy side by side and every scan the engines read
// differently. Prints Markdown (the CI job adds it to the run summary).
//
//   node scripts/replay-compare.mjs web.json vision.json [--title "name"]

import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const title = args.includes('--title') ? args[args.indexOf('--title') + 1] : undefined;
const [webPath, visionPath] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--title');
if (!webPath || !visionPath) {
  console.error('usage: node scripts/replay-compare.mjs <web.json> <vision.json> [--title name]');
  process.exit(2);
}
const web = JSON.parse(readFileSync(webPath, 'utf8'));
const vision = JSON.parse(readFileSync(visionPath, 'utf8'));
for (const [name, r] of [['web', web], ['vision', vision]]) {
  if (r.error || !r.summary) throw new Error(`${name} report has no results${r.error ? `: ${r.error}` : ''}`);
}

const pct = (s, n) => (s.withTruth ? `${Math.round((n / s.withTruth) * 100)}% (${n}/${s.withTruth})` : '—');
const conf = (s) => {
  const c = s.foilConfusion;
  return `${c.tp} found · ${c.fn} missed · ${c.fp} false · ${c.tn} non-foil · ${c.unsure} asked`;
};
const W = web.summary;
const V = vision.summary;
const lines = [];
lines.push(`### ${title ? `${title}: ` : ''}Tesseract (web) vs Apple Vision (iOS)`, '');
lines.push(`${V.entries} scans replayed, ${V.withTruth} with a known card.`, '');
lines.push('| | Tesseract (web) | Vision (iOS) |', '|---|---|---|');
lines.push(`| Set code | ${pct(W, W.set)} | ${pct(V, V.set)} |`);
lines.push(`| Collector number | ${pct(W, W.number)} | ${pct(V, V.number)} |`);
lines.push(`| **Both** | **${pct(W, W.both)}** | **${pct(V, V.both)}** |`);
lines.push(`| Foil decided right | ${pct(W, W.foil)} | ${pct(V, V.foil)} |`);
lines.push(`| Foil detail | ${conf(W)} | ${conf(V)} |`);
const ms = vision.rows.map((r) => r.ms).filter((x) => typeof x === 'number');
if (ms.length) {
  ms.sort((a, b) => a - b);
  lines.push(`| OCR time per scan (both passes) | — | median ${ms[Math.floor(ms.length / 2)]} ms on the CI Mac |`);
}

const fmt = (r) => (r ? `${(r.read.set ?? '?').toUpperCase()} #${r.read.number ?? '?'}${r.read.unsure ? ' ★?' : r.read.foil ? ' ★' : ''}` : '—');
const ok = (r) => r && r.truth && r.setOk && r.numberOk && r.foilOk;
const byId = new Map(web.rows.map((r) => [r.id, r]));
const diffs = vision.rows
  .map((v) => ({ v, w: byId.get(v.id) }))
  .filter(({ v, w }) => fmt(v) !== fmt(w) || (v.truth && ok(v) !== ok(w)));
if (diffs.length) {
  lines.push('', `**${diffs.length} scan(s) read differently:**`, '');
  lines.push('| Scan | Truth | Tesseract | Vision |', '|---|---|---|---|');
  const cell = (r) => (r ? `${ok(r) ? '✅' : r.truth ? '❌' : ''} ${fmt(r)}<br><sub>${r.texts.map((t) => t.replace(/\n/g, ' / ').replace(/\|/g, '\\|')).join('<br>')}</sub>` : '—');
  for (const { v, w } of diffs) {
    const t = v.truth ? `${v.truth.set.toUpperCase()} #${v.truth.number}${v.truth.foil ? ' ★' : ''}` : '(unknown)';
    lines.push(`| ${v.id} | ${t} | ${cell(w)} | ${cell(v)} |`);
  }
} else {
  lines.push('', 'Both engines read every scan the same way.');
}
console.log(lines.join('\n'));
