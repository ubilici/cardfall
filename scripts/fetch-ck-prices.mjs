// Builds Card Kingdom price shards (retail = what CK sells for, buylist = what CK pays) keyed by Scryfall id from MTGJSON.
//
//   node scripts/fetch-ck-prices.mjs <outDir> [--prices file.json(.gz)] [--ids cardIdentifiers.csv(.gz)]
//
// Output: <outDir>/meta.json            { date, count, generatedAt }
//         <outDir>/<0-f>.json           { "<scryfallId>": [retail normal, foil, etched, buylist normal, foil, etched] }
//                                       (USD, null = none, trailing nulls dropped)
//
// Runs daily in the Pages workflow. MTGJSON layout used:
//   AllPricesToday: data[uuid].paper.cardkingdom.{retail|buylist}.{normal|foil|etched} = { "YYYY-MM-DD": price }
//   cardIdentifiers.csv: columns `uuid`, `scryfallId`

import { createReadStream, createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, gunzipSync } from 'node:zlib';

const API = 'https://mtgjson.com/api/v5';
const UA = 'cardfall-price-sync (GitHub Actions)';
const MIN_EXPECTED = 5000;

const args = process.argv.slice(2);
const outDir = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!outDir) {
  console.error('usage: fetch-ck-prices.mjs <outDir> [--prices file] [--ids file]');
  process.exit(2);
}

const work = join(tmpdir(), 'cardfall-ck');
mkdirSync(work, { recursive: true });

async function download(urls, dest) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!res.ok) {
        console.log(`  ${url} → HTTP ${res.status}`);
        continue;
      }
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
      console.log(`  ${url} → ok`);
      return url;
    } catch (e) {
      console.log(`  ${url} → ${e.message}`);
    }
  }
  return null;
}

function readMaybeGzip(path) {
  const buf = readFileSync(path);
  return buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf;
}

/** Minimal CSV line splitter (quoted fields, doubled quotes). */
function splitCsv(line) {
  const out = [];
  let cur = '',
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

async function readIdentifiers(path) {
  const head = readFileSync(path).subarray(0, 2);
  const raw = createReadStream(path);
  const input = head[0] === 0x1f && head[1] === 0x8b ? raw.pipe(createGunzip()) : raw;
  const map = new Map();
  let ui = -1,
    si = -1;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (ui < 0) {
      const h = splitCsv(line).map((s) => s.trim());
      ui = h.indexOf('uuid');
      si = h.indexOf('scryfallId');
      if (ui < 0 || si < 0) throw new Error(`identifier CSV lacks uuid/scryfallId columns: ${h.slice(0, 12).join(',')}`);
      continue;
    }
    const f = splitCsv(line);
    if (f[ui] && f[si]) map.set(f[ui], f[si]);
  }
  return map;
}

const latest = (byDate) => {
  if (!byDate || typeof byDate !== 'object') return null;
  const dates = Object.keys(byDate).sort();
  const v = dates.length ? Number(byDate[dates[dates.length - 1]]) : NaN;
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
};

async function main() {
  // ---- prices
  let pricesPath = opt('prices');
  if (!pricesPath) {
    console.log('Downloading AllPricesToday…');
    pricesPath = join(work, 'AllPricesToday.json.gz');
    if (!(await download([`${API}/AllPricesToday.json.gz`, `${API}/AllPricesToday.json`], pricesPath))) throw new Error('could not download AllPricesToday');
  }
  const prices = JSON.parse(readMaybeGzip(pricesPath).toString('utf8'));
  const data = prices.data ?? prices;
  const date = prices.meta?.date ?? new Date().toISOString().slice(0, 10);
  console.log(`Prices: ${Object.keys(data).length} uuids, meta date ${date}`);

  // ---- identifiers
  let idsPath = opt('ids');
  if (!idsPath) {
    console.log('Downloading cardIdentifiers…');
    idsPath = join(work, 'cardIdentifiers.csv.gz');
    const ok = await download([`${API}/csv/cardIdentifiers.csv.gz`, `${API}/csv/cardIdentifiers.csv`], idsPath);
    if (!ok) {
      console.log('Falling back to AllPrintingsCSVFiles archive…');
      const tar = join(work, 'AllPrintingsCSVFiles.tar.gz');
      if (!(await download([`${API}/AllPrintingsCSVFiles.tar.gz`], tar))) throw new Error('could not download identifiers');
      const list = execFileSync('tar', ['-tzf', tar]).toString().split('\n');
      const member = list.find((m) => m.endsWith('cardIdentifiers.csv'));
      if (!member) throw new Error('cardIdentifiers.csv not in archive');
      execFileSync('tar', ['-xzf', tar, '-C', work, member]);
      idsPath = join(work, member);
    }
  }
  const ids = await readIdentifiers(idsPath);
  console.log(`Identifiers: ${ids.size} uuid → scryfallId`);

  // ---- extract
  const out = new Map();
  let withCk = 0,
    withBuylist = 0;
  for (const [uuid, entry] of Object.entries(data)) {
    const ck = entry?.paper?.cardkingdom;
    const retail = ck?.retail ?? {};
    const buylist = ck?.buylist ?? {};
    if (!ck?.retail && !ck?.buylist) continue;
    withCk++;
    if (ck.buylist) withBuylist++;
    const sid = ids.get(uuid);
    if (!sid) continue;
    const row = [latest(retail.normal), latest(retail.foil), latest(retail.etched), latest(buylist.normal), latest(buylist.foil), latest(buylist.etched)];
    if (row.every((v) => v == null)) continue;
    const prev = out.get(sid);
    // Several MTGJSON uuids can share a Scryfall id: keep the first non-null per finish.
    out.set(sid, prev ? prev.map((v, i) => v ?? row[i]) : row);
  }
  console.log(`Card Kingdom: ${withCk} uuids with prices (${withBuylist} with buylist), ${out.size} mapped to Scryfall ids`);
  if (out.size < MIN_EXPECTED && !opt('prices')) throw new Error(`only ${out.size} prices — format changed?`);

  // ---- write shards
  mkdirSync(outDir, { recursive: true });
  const shards = {};
  for (const [sid, row] of out) {
    const k = sid[0].toLowerCase();
    const r = row.map((v) => v ?? null);
    while (r.length && r[r.length - 1] === null) r.pop();
    (shards[k] ??= {})[sid] = r;
  }
  for (const k of '0123456789abcdef') writeFileSync(join(outDir, `${k}.json`), JSON.stringify(shards[k] ?? {}));
  writeFileSync(join(outDir, 'meta.json'), JSON.stringify({ date, count: out.size, generatedAt: new Date().toISOString() }));
  console.log(`Wrote ${out.size} prices to ${outDir}`);
}

main().catch((e) => {
  console.error(`fetch-ck-prices failed: ${e.message}`);
  process.exit(1);
});

