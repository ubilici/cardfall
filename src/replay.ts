// Replay tool: re-runs collector OCR + parsing + foil detection on the crops stored in a debug
// export and scores the result against the final card of each scan (after user corrections).
// Used to tune thresholds on real drop-stand footage. Results are also exposed on
// window.__replay for the headless runner (scripts/replay.mjs).

import './style.css';
import type { GrayImage } from './imageproc';
import { initOcr } from './ocr';
import { mergeParses, prepareCollector, readCollectorPass } from './recognize';
import { knownSetCodes } from './scryfall';
import { FOIL_EVIDENCE } from './separator';
import type { ScanEntry } from './session';
import { h } from './ui/dom';

interface RowResult {
  id: string;
  truth?: { set: string; number: string; foil: boolean };
  read: { set?: string; number?: string; foil: boolean; unsure: boolean };
  setOk?: boolean;
  numberOk?: boolean;
  foilOk?: boolean;
  /** Template evidence per pass (> 0 star, < 0 bullet). */
  evidence: number[];
  texts: string[];
  separator: string[];
}

interface Summary {
  entries: number;
  withTruth: number;
  set: number;
  number: number;
  both: number;
  foil: number;
  /** Decided reads; `unsure` = asked the user instead. */
  foilConfusion: { tp: number; fp: number; fn: number; tn: number; unsure: number };
  evidence: { foil: number[]; nonfoil: number[] };
}

declare global {
  interface Window {
    __replay?: { done: boolean; summary?: Summary; rows?: RowResult[]; error?: string };
  }
}

async function grayFromDataUrl(url: string): Promise<GrayImage> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
  const data = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = rgba[j];
  return { w: c.width, h: c.height, data };
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—');

async function replay(entries: ScanEntry[], onRow: (r: RowResult, e: ScanEntry) => void): Promise<{ rows: RowResult[]; summary: Summary }> {
  await initOcr();
  const known = await knownSetCodes();
  // Offline fallback: at least the sets of the cards in this export are "known".
  for (const e of entries) if (e.card) known.add(e.card.set);
  const rows: RowResult[] = [];
  for (const e of entries) {
    if (!e.crops?.collector) continue;
    const raw = await grayFromDataUrl(e.crops.collector);
    const imgs = prepareCollector(raw);
    const passes = [];
    for (const [pass, canvas] of [
      ['binary', imgs.binCanvas],
      ['gray', imgs.normCanvas],
    ] as const) {
      passes.push(await readCollectorPass(pass, canvas, imgs, known));
    }
    const merged = mergeParses(passes.map((p) => p.parsed));
    // The List cards are read as their original printing: count that as a correct read.
    const truthSet = e.card?.set === 'plst' ? e.card.number.split('-')[0].toLowerCase() : e.card?.set;
    const truthNum = e.card?.set === 'plst' ? e.card.number.split('-').slice(1).join('-') : e.card?.number;
    const truth = e.card && e.status === 'matched' ? { set: truthSet!, number: truthNum!, foil: e.finish !== 'nonfoil' } : undefined;
    const read = { set: merged.setCandidates[0], number: merged.numberCandidates[0], foil: merged.foil ?? false, unsure: !!merged.foilUnsure && merged.foil === undefined };
    const r: RowResult = {
      id: e.id,
      truth,
      read,
      setOk: truth ? read.set === truth.set : undefined,
      numberOk: truth ? read.number === truth.number : undefined,
      // An unsure read is asked, not saved wrong: counted apart, not as an error.
      foilOk: truth ? read.unsure || read.foil === truth.foil : undefined,
      evidence: passes.map((p) => p.evidence).filter((s): s is number => s !== undefined),
      texts: passes.map((p) => `[${p.ocr.pass} ${Math.round(p.ocr.confidence)}%] ${p.ocr.text}`),
      separator: passes.map((p) => p.separator),
    };
    rows.push(r);
    onRow(r, e);
  }
  const scored = rows.filter((r) => r.truth);
  const decided = scored.filter((r) => !r.read.unsure);
  const s: Summary = {
    entries: rows.length,
    withTruth: scored.length,
    set: scored.filter((r) => r.setOk).length,
    number: scored.filter((r) => r.numberOk).length,
    both: scored.filter((r) => r.setOk && r.numberOk).length,
    foil: scored.filter((r) => r.foilOk && !r.read.unsure).length,
    foilConfusion: {
      tp: decided.filter((r) => r.truth!.foil && r.read.foil).length,
      fp: decided.filter((r) => !r.truth!.foil && r.read.foil).length,
      fn: decided.filter((r) => r.truth!.foil && !r.read.foil).length,
      tn: decided.filter((r) => !r.truth!.foil && !r.read.foil).length,
      unsure: scored.length - decided.length,
    },
    evidence: {
      foil: scored.filter((r) => r.truth!.foil).flatMap((r) => r.evidence).sort((a, b) => a - b),
      nonfoil: scored.filter((r) => !r.truth!.foil).flatMap((r) => r.evidence).sort((a, b) => a - b),
    },
  };
  return { rows, summary: s };
}

// ---- page ----------------------------------------------------------------------------

const rowsEl = document.getElementById('rows')!;
const summaryEl = document.getElementById('summary')!;
const mark = (ok?: boolean) => (ok === undefined ? '·' : ok ? '✓' : '✗');

function renderSummary(s: Summary) {
  const fmt = (xs: number[]) => (xs.length ? xs.map((x) => x.toFixed(2)).join(' ') : '—');
  summaryEl.replaceChildren(
    h(
      'div',
      { class: 'replay-summary' },
      h('div', {}, `${s.entries} scans replayed, ${s.withTruth} with a known card`),
      h('div', {}, `Set code ${pct(s.set, s.withTruth)} · number ${pct(s.number, s.withTruth)} · both ${pct(s.both, s.withTruth)} · foil ${pct(s.foil, s.withTruth)}`),
      h(
        'div',
        {},
        `Foil: ${s.foilConfusion.tp} found, ${s.foilConfusion.fn} missed, ${s.foilConfusion.fp} false alarms, ${s.foilConfusion.tn} correct non-foil, ${s.foilConfusion.unsure} asked`,
      ),
      h('div', { class: 'muted' }, `Star evidence (±${FOIL_EVIDENCE} decides) — foil cards: ${fmt(s.evidence.foil)}`),
      h('div', { class: 'muted' }, `Star evidence — non-foil cards: ${fmt(s.evidence.nonfoil)}`),
    ),
  );
}

function renderRow(r: RowResult, e: ScanEntry) {
  rowsEl.append(
    h(
      'div',
      { class: `replay-row ${r.truth && !(r.setOk && r.numberOk && r.foilOk) ? 'bad' : ''}` },
      h('img', { class: 'crop', src: e.crops.collectorOcr, alt: '' }),
      h(
        'div',
        {},
        h('b', {}, r.truth ? `${r.truth.set.toUpperCase()} #${r.truth.number}${r.truth.foil ? ' ★' : ''}` : 'unknown card'),
        ` — read ${r.read.set?.toUpperCase() ?? '?'} #${r.read.number ?? '?'}${r.read.unsure ? ' ★?' : r.read.foil ? ' ★' : ''}  [set ${mark(r.setOk)} number ${mark(r.numberOk)} foil ${mark(r.foilOk)}]`,
        ...r.texts.map((t) => h('pre', {}, t)),
        ...r.separator.map((t) => h('div', { class: 'muted small' }, t)),
      ),
    ),
  );
}

window.__replay = { done: false };
(document.getElementById('file') as HTMLInputElement).onchange = async (ev) => {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (!file) return;
  rowsEl.replaceChildren();
  summaryEl.textContent = 'Loading OCR and replaying…';
  window.__replay = { done: false };
  try {
    const json = JSON.parse(await file.text());
    const entries: ScanEntry[] = Array.isArray(json) ? json : json.entries;
    if (!Array.isArray(entries)) throw new Error('Not a Cardfall debug export.');
    const { rows, summary } = await replay(entries, renderRow);
    renderSummary(summary);
    window.__replay = { done: true, rows, summary };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    summaryEl.textContent = `Error: ${msg}`;
    window.__replay = { done: true, error: msg };
  }
};
