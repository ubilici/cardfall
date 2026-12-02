// Collection CSV import (Moxfield, ManaBox, Archidekt, Cardfall's own exports, most similar CSVs).
// Columns are matched by header name; cards are resolved with Scryfall /cards/collection.

import { addImported, notifyChanged, type Condition } from './inventory';
import { ckPrices } from './prices';
import { cardsByIdentifiers, type Finish, type ScryCard } from './scryfall';

/** RFC 4180-ish CSV parser: quoted fields, doubled quotes, newlines inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface ImportRow {
  line: number;
  qty: number;
  /** Copies marked for trade/sale (Moxfield "Tradelist Count"). */
  forSale: number;
  name?: string;
  set?: string;
  number?: string;
  scryfallId?: string;
  finish: Finish;
  condition: Condition;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

const COLS = {
  qty: ['count', 'quantity', 'qty', 'amount'],
  forSale: ['tradelistcount'],
  name: ['name', 'cardname'],
  set: ['edition', 'setcode', 'editioncode', 'set'],
  number: ['collectornumber', 'cardnumber', 'number', 'collectorsnumber'],
  scryfallId: ['scryfallid'],
  finish: ['foil', 'finish', 'printing'],
  condition: ['condition'],
};

export function parseFinish(v: string | undefined): Finish {
  const s = (v ?? '').trim().toLowerCase();
  if (s.includes('etched')) return 'etched';
  if (!s || /^(no|false|0|normal|nonfoil|non-foil|non foil|regular)$/.test(s)) return 'nonfoil';
  if (/foil|^(yes|true|1)$/.test(s)) return 'foil';
  return 'nonfoil';
}

export function parseCondition(v: string | undefined): Condition {
  const s = (v ?? '').trim().toLowerCase().replace(/[_-]/g, ' ');
  if (!s || /^(m|mint|nm|near mint|nearmint)$/.test(s)) return 'NM';
  if (/^(lp|lightly played|light played|ex|excellent|sp|slightly played)$/.test(s)) return 'LP';
  if (/^(mp|moderately played|gd|good)$/.test(s)) return 'MP';
  if (/^(hp|heavily played|heavy played|played|pl)$/.test(s)) return 'HP';
  if (/^(d|dmg|damaged|poor|po)$/.test(s)) return 'DMG';
  return 'NM';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Turns CSV text into import rows. Throws if no usable columns are found. */
export function rowsFromCsv(text: string): { rows: ImportRow[]; skipped: number } {
  let table = parseCsv(text);
  if (table[0]?.[0]?.toLowerCase().startsWith('sep=')) table = table.slice(1);
  if (table.length < 2) throw new Error('The file has no rows.');
  const header = table[0].map(norm);
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, col(names)])) as Record<keyof typeof COLS, number>;
  if (idx.name < 0 && idx.scryfallId < 0) throw new Error('No "Name" or "Scryfall ID" column found.');
  const rows: ImportRow[] = [];
  let skipped = 0;
  table.slice(1).forEach((r, n) => {
    const get = (i: number) => (i >= 0 ? r[i]?.trim() : undefined) || undefined;
    const qty = idx.qty >= 0 ? parseInt(get(idx.qty) ?? '0', 10) : 1;
    const id = get(idx.scryfallId);
    const name = get(idx.name);
    if (!(qty > 0) || (!name && !(id && UUID.test(id)))) {
      skipped++;
      return;
    }
    rows.push({
      line: n + 2,
      qty,
      forSale: Math.min(qty, Math.max(0, parseInt(get(idx.forSale) ?? '0', 10) || 0)),
      name,
      set: get(idx.set)?.toLowerCase(),
      number: get(idx.number),
      scryfallId: id && UUID.test(id) ? id.toLowerCase() : undefined,
      finish: parseFinish(get(idx.finish)),
      condition: parseCondition(get(idx.condition)),
    });
  });
  return { rows, skipped };
}

export type Identifier = { id: string } | { set: string; collector_number: string } | { name: string; set?: string };

/** Best Scryfall identifier for a row: id, then set + number, then name (+ set). */
export function identifierFor(r: ImportRow): Identifier {
  if (r.scryfallId) return { id: r.scryfallId };
  if (r.set && r.number) return { set: r.set, collector_number: r.number.replace(/^0+(?=\d)/, '') };
  return r.set ? { name: r.name!, set: r.set } : { name: r.name! };
}

/** Finds the card Scryfall returned for an identifier. */
export function matchCard(ident: Identifier, cards: ScryCard[]): ScryCard | undefined {
  if ('id' in ident) return cards.find((c) => c.id === ident.id);
  if ('collector_number' in ident) return cards.find((c) => c.set === ident.set.toLowerCase() && c.collector_number === ident.collector_number);
  const n = ident.name.toLowerCase();
  return cards.find(
    (c) => (c.name.toLowerCase() === n || c.name.toLowerCase().split(' // ')[0] === n) && (!ident.set || c.set === ident.set.toLowerCase()),
  );
}

export interface ImportResult {
  added: number;
  entries: number;
  notFound: ImportRow[];
}

/** Resolves rows with Scryfall and adds them to the inventory. */
export async function runImport(rows: ImportRow[], onProgress?: (done: number, total: number) => void): Promise<ImportResult> {
  const idents = rows.map(identifierFor);
  // Deduplicate identical identifiers so a CSV with repeated lines costs one lookup.
  const unique = [...new Map(idents.map((i) => [JSON.stringify(i), i])).values()];
  const cards = await cardsByIdentifiers(unique, (d) => onProgress?.(d, unique.length));
  const result: ImportResult = { added: 0, entries: 0, notFound: [] };
  for (let n = 0; n < rows.length; n++) {
    const r = rows[n];
    const card = matchCard(idents[n], cards);
    if (!card) {
      result.notFound.push(r);
      continue;
    }
    const finish: Finish = card.finishes.includes(r.finish) ? r.finish : r.finish === 'nonfoil' ? ((card.finishes[0] as Finish) ?? 'nonfoil') : card.finishes.includes('foil') ? 'foil' : r.finish;
    const ck = await ckPrices(card.id, finish);
    addImported(card, { finish, condition: r.condition, qty: r.qty, forSale: r.forSale, ckPrice: ck.retail, ckBuylist: ck.buylist });
    result.added += r.qty;
    result.entries++;
  }
  notifyChanged();
  return result;
}
