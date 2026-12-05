// Strips a Cardfall debug export down to what the replay tools need: per scan the collector crop, the
// final card (set + number) and the finish. Card photos, title crops, OCR logs, device info and prices are
// dropped, so the result can be kept in tuning/ as a regression set.
//
//   node scripts/strip-export.mjs cardfall-scans.json tuning/<name>.json

import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node scripts/strip-export.mjs <debug-export.json> <out.json>');
  process.exit(2);
}
const json = JSON.parse(readFileSync(input, 'utf8'));
const entries = Array.isArray(json) ? json : json.entries;
if (!Array.isArray(entries)) throw new Error('Not a Cardfall debug export.');

const out = {
  app: 'cardfall',
  stripped: true,
  version: json.version,
  entries: entries
    .filter((e) => e.crops?.collector)
    .map((e) => ({
      id: e.id,
      status: e.status,
      ...(e.card ? { card: { set: e.card.set, number: e.card.number, name: e.card.name } } : {}),
      finish: e.finish,
      crops: { collector: e.crops.collector },
    })),
};
writeFileSync(output, JSON.stringify(out, null, 1) + '\n');
const kb = (s) => Math.round(Buffer.byteLength(s) / 1024);
console.log(`${out.entries.length} scans → ${output} (${kb(JSON.stringify(out))} KB, was ${kb(readFileSync(input, 'utf8'))} KB)`);
