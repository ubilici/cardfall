// Headless replay of a Cardfall debug export (Scan log → Export debug JSON).
//
//   npm run build
//   node scripts/replay.mjs path/to/cardfall-scans.json [--json report.json]
//
// Serves dist/ with `vite preview`, opens replay.html in headless Chromium (needs the
// `playwright` package and its Chromium), replays every scan and prints accuracy, the star-score
// distribution for foil / non-foil cards, and the scans that were read wrong.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { preview } from 'vite';

const args = process.argv.slice(2);
const input = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--json');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : undefined;
if (!input) {
  console.error('usage: node scripts/replay.mjs <debug-export.json> [--json report.json]');
  process.exit(2);
}
JSON.parse(readFileSync(input, 'utf8')); // fail early on a broken file

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  try {
    // A global install (NODE_PATH) is only visible to require().
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    console.error('This script needs Playwright: npm i -D playwright && npx playwright install chromium');
    process.exit(2);
  }
}

const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // Scryfall is only used for the set list; without network the export's own sets are used.
  await page.goto(new URL('replay.html', url).href);
  await page.setInputFiles('#file', resolve(input));
  await page.waitForFunction(() => window.__replay?.done, null, { timeout: 30 * 60 * 1000 });
  const res = await page.evaluate(() => window.__replay);
  if (res.error) throw new Error(res.error);
  const s = res.summary;
  const pct = (n) => (s.withTruth ? `${Math.round((n / s.withTruth) * 100)}%` : '—');
  console.log(`${s.entries} scans replayed, ${s.withTruth} with a known card`);
  console.log(`set ${pct(s.set)} · number ${pct(s.number)} · both ${pct(s.both)} · foil ${pct(s.foil)}`);
  const c = s.foilConfusion;
  console.log(`foil: ${c.tp} found, ${c.fn} missed, ${c.fp} false alarms, ${c.tn} correct non-foil, ${c.unsure} asked`);
  console.log(`star evidence foil:     ${s.evidence.foil.map((x) => x.toFixed(2)).join(' ') || '—'}`);
  console.log(`star evidence non-foil: ${s.evidence.nonfoil.map((x) => x.toFixed(2)).join(' ') || '—'}`);
  const wrong = res.rows.filter((r) => r.truth && !(r.setOk && r.numberOk && r.foilOk));
  if (wrong.length) console.log(`\n${wrong.length} misread:`);
  for (const r of wrong) {
    console.log(`- ${r.truth.set.toUpperCase()} #${r.truth.number}${r.truth.foil ? ' ★' : ''} read as ${r.read.set ?? '?'} #${r.read.number ?? '?'}${r.read.unsure ? ' ★?' : r.read.foil ? ' ★' : ''}`);
    for (const t of r.texts) console.log(`    ${t.replace(/\n/g, ' / ')}`);
  }
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res, null, 1));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
