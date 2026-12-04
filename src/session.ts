// Scan log for this test build: every capture with its outcome and OCR debug data.
// Persisted in IndexedDB so a reload does not lose a test run. (The real inventory comes later.)

import { createStore, get, set } from 'idb-keyval';
import type { Recognition } from './recognize';
import { cardImage, pricesFor, type Finish, type ScryCard } from './scryfall';

export interface ScanEntry {
  id: string;
  time: number;
  status: Recognition['status'];
  method?: Recognition['method'];
  card?: {
    id: string;
    name: string;
    set: string;
    setName: string;
    number: string;
    rarity: string;
    finishes: string[];
    image?: string;
    imageSmall?: string;
  };
  finish: Finish;
  foilRead?: boolean;
  /** ★ vs • was unclear (the review asks when the printing exists both as foil and non-foil). */
  foilUnsure?: boolean;
  /** Set/number match whose title read as another card: the review asked "Is this …?". */
  nameCheck?: { read: string; similarity: number; alt?: string };
  prices?: { eur: string | null; usd: string | null };
  /** True once the user corrected set/number/foil/printing. */
  edited: boolean;
  /** Inventory copy created from this scan (for undo). */
  inventory?: { key: string; copyId: string };
  thumb: string;
  crops: Recognition['crops'];
  ocr: { collector: { pass: string; text: string; confidence: number }[]; title?: string; titleQuery?: string };
  parsed: { set?: string; number?: string; lang?: string; rarity?: string; separator?: string };
  quality: { sharpness: number; contrast: number; glare: number; pxPerMm: number; overall: string };
  log: string[];
  ms: number;
  error?: string;
}

const store = createStore('cardfall', 'session');
const KEY = 'entries';
const MAX = 300;

let entries: ScanEntry[] = [];
const listeners = new Set<() => void>();

export async function loadSession() {
  entries = ((await get(KEY, store)) as ScanEntry[] | undefined) ?? [];
  emit();
}

function persist() {
  set(KEY, entries.slice(-MAX), store).catch((e) => console.warn('session save failed', e));
}

function emit() {
  listeners.forEach((l) => l());
}

export function onSessionChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function allEntries(): readonly ScanEntry[] {
  return entries;
}

export function cardSummary(card: ScryCard): ScanEntry['card'] {
  return {
    id: card.id,
    name: card.name,
    set: card.set,
    setName: card.set_name,
    number: card.collector_number,
    rarity: card.rarity,
    finishes: card.finishes,
    image: cardImage(card, 'normal'),
    imageSmall: cardImage(card, 'small'),
  };
}

export function entryFromRecognition(id: string, thumb: string, r: Recognition): ScanEntry {
  return {
    id,
    time: Date.now(),
    status: r.status,
    method: r.method,
    card: r.card ? cardSummary(r.card) : undefined,
    finish: r.finish,
    foilRead: r.foilRead,
    foilUnsure: r.foilUnsure || undefined,
    nameCheck: r.nameCheck ? { read: r.nameCheck.read, similarity: r.nameCheck.similarity, alt: r.nameCheck.alt?.name } : undefined,
    prices: r.card ? pricesFor(r.card, r.finish) : undefined,
    edited: false,
    thumb,
    crops: r.crops,
    ocr: {
      collector: r.ocr.collector.map((o) => ({ pass: o.pass, text: o.text, confidence: Math.round(o.confidence) })),
      title: r.ocr.title?.text,
      titleQuery: r.ocr.titleQuery,
    },
    parsed: {
      set: r.parsed.setCode,
      number: r.parsed.collectorNumber,
      lang: r.parsed.lang,
      rarity: r.parsed.rarity,
      separator: r.parsed.separator,
    },
    quality: {
      sharpness: +r.quality.sharpness.toFixed(3),
      contrast: r.quality.contrast,
      glare: +r.quality.glare.toFixed(4),
      pxPerMm: +r.quality.pxPerMm.toFixed(2),
      overall: r.quality.overall,
    },
    log: r.log,
    ms: r.ms,
    error: r.error,
  };
}

export function addEntry(e: ScanEntry) {
  entries.push(e);
  if (entries.length > MAX) entries = entries.slice(-MAX);
  persist();
  emit();
}

export function updateEntry(id: string, patch: Partial<ScanEntry>) {
  const i = entries.findIndex((e) => e.id === id);
  if (i < 0) return;
  entries[i] = { ...entries[i], ...patch };
  persist();
  emit();
}

export function removeEntry(id: string) {
  entries = entries.filter((e) => e.id !== id);
  persist();
  emit();
}

export function clearSession() {
  entries = [];
  persist();
  emit();
}

/** Debug export: everything incl. OCR crops, so failures can be analysed offline. */
/** Device/setup facts added to debug exports so they don't have to be reported by hand. */
let exportContext: () => Record<string, unknown> = () => ({});
export function setExportContext(fn: () => Record<string, unknown>) {
  exportContext = fn;
}

export function exportJson(): Blob {
  const payload = {
    app: 'cardfall',
    version: __APP_VERSION__,
    exportedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    context: exportContext(),
    entries,
  };
  return new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
}

export function stats() {
  const s = { total: entries.length, matched: 0, setNumber: 0, name: 0, choose: 0, failed: 0, edited: 0 };
  for (const e of entries) {
    if (e.status === 'matched') s.matched++;
    if (e.status === 'choose') s.choose++;
    if (e.status === 'failed') s.failed++;
    if (e.method === 'set-number') s.setNumber++;
    if (e.method === 'name') s.name++;
    if (e.edited) s.edited++;
  }
  return s;
}
