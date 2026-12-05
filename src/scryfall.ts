// Minimal Scryfall client. Scryfall asks for ≤10 requests/s (50–100 ms spacing) and an
// Accept header; browsers send their own User-Agent (it cannot be overridden from JS).

const API = 'https://api.scryfall.com';
const MIN_SPACING_MS = 110;

export interface ImageUris {
  small: string;
  normal: string;
  large: string;
  png: string;
  art_crop: string;
  border_crop: string;
}

export interface Prices {
  usd: string | null;
  usd_foil: string | null;
  usd_etched: string | null;
  eur: string | null;
  eur_foil: string | null;
  eur_etched?: string | null;
}

export interface ScryCard {
  object: 'card';
  id: string;
  name: string;
  lang: string;
  set: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  finishes: string[];
  prices: Prices;
  colors?: string[];
  color_identity?: string[];
  type_line?: string;
  image_uris?: ImageUris;
  card_faces?: { name: string; image_uris?: ImageUris; colors?: string[] }[];
  released_at: string;
  scryfall_uri: string;
  /** Store pages of this printing (TCGplayer, Cardmarket, …). */
  purchase_uris?: PurchaseUris;
}

export interface PurchaseUris {
  tcgplayer?: string;
  cardmarket?: string;
  cardhoarder?: string;
}

let lastRequest = 0;
let chain: Promise<unknown> = Promise.resolve();

/** Serialises requests with Scryfall-friendly spacing. Resolves to null on 404. */
function request<T>(path: string, body?: unknown): Promise<T | null> {
  const run = async (): Promise<T | null> => {
    const wait = lastRequest + MIN_SPACING_MS - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequest = performance.now();
    const res = await fetch(
      API + path,
      body === undefined
        ? { headers: { Accept: 'application/json' } }
        : { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    );
    if (res.status === 404) return null;
    if (res.status === 429) throw new Error('Scryfall rate limit hit (429)');
    if (!res.ok) throw new Error(`Scryfall ${res.status} for ${path}`);
    return (await res.json()) as T;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

const cardCache = new Map<string, ScryCard | null>();

export async function cardBySetNumber(set: string, number: string, lang?: string): Promise<ScryCard | null> {
  const path = `/cards/${encodeURIComponent(set.toLowerCase())}/${encodeURIComponent(number)}${lang && lang !== 'en' ? '/' + lang : ''}`;
  if (cardCache.has(path)) return cardCache.get(path)!;
  const card = await request<ScryCard>(path);
  cardCache.set(path, card);
  return card;
}

export async function cardNamedFuzzy(name: string, set?: string): Promise<ScryCard | null> {
  const q = new URLSearchParams({ fuzzy: name });
  if (set) q.set('set', set);
  const path = `/cards/named?${q}`;
  if (cardCache.has(path)) return cardCache.get(path)!;
  const card = await request<ScryCard>(path);
  cardCache.set(path, card);
  return card;
}

interface List<T> {
  data: T[];
  has_more: boolean;
  next_page?: string;
}

/** All English paper printings of an exact card name (newest first). */
export async function printsOf(name: string): Promise<ScryCard[]> {
  const q = new URLSearchParams({ q: `!"${name}" game:paper`, unique: 'prints', order: 'released', dir: 'desc' });
  const list = await request<List<ScryCard>>(`/cards/search?${q}`);
  return list?.data ?? [];
}

/** Up to 75 cards per call by Scryfall id (used for the daily price refresh). */
export async function cardsByIds(ids: string[]): Promise<ScryCard[]> {
  const out: ScryCard[] = [];
  for (let i = 0; i < ids.length; i += 75) {
    const res = await request<{ data: ScryCard[] }>('/cards/collection', { identifiers: ids.slice(i, i + 75).map((id) => ({ id })) });
    out.push(...(res?.data ?? []));
  }
  return out;
}

/** Resolves up to 75 identifiers per request (id, set + collector_number, or name [+ set]). */
export async function cardsByIdentifiers(idents: object[], onProgress?: (done: number) => void): Promise<ScryCard[]> {
  const out: ScryCard[] = [];
  for (let i = 0; i < idents.length; i += 75) {
    const res = await request<{ data: ScryCard[] }>('/cards/collection', { identifiers: idents.slice(i, i + 75) });
    out.push(...(res?.data ?? []));
    onProgress?.(Math.min(idents.length, i + 75));
  }
  return out;
}

/** Colours of a card, falling back to the faces of double-faced cards. */
export function cardColors(card: ScryCard): string[] {
  if (card.colors) return card.colors;
  return [...new Set((card.card_faces ?? []).flatMap((f) => f.colors ?? []))];
}

const SETS_KEY = 'cardfall.sets.v1';
const DAY = 24 * 3600 * 1000;

/** Known set codes (lowercase), cached for a day. Used to correct OCR'd set codes. */
export async function knownSetCodes(): Promise<Set<string>> {
  try {
    const cached = JSON.parse(localStorage.getItem(SETS_KEY) ?? 'null') as { ts: number; codes: string[] } | null;
    if (cached && Date.now() - cached.ts < DAY) return new Set(cached.codes);
  } catch {
    /* ignore */
  }
  try {
    const list = await request<List<{ code: string }>>('/sets');
    const codes = (list?.data ?? []).map((s) => s.code.toLowerCase());
    if (codes.length) localStorage.setItem(SETS_KEY, JSON.stringify({ ts: Date.now(), codes }));
    return new Set(codes);
  } catch (e) {
    console.warn('Could not load Scryfall sets', e);
    const stale = JSON.parse(localStorage.getItem(SETS_KEY) ?? 'null') as { codes: string[] } | null;
    return new Set(stale?.codes ?? []);
  }
}

export function cardImage(card: ScryCard, size: keyof ImageUris = 'normal'): string | undefined {
  return card.image_uris?.[size] ?? card.card_faces?.[0]?.image_uris?.[size];
}

export type Finish = 'nonfoil' | 'foil' | 'etched';

export function pricesFor(card: ScryCard, finish: Finish): { eur: string | null; usd: string | null } {
  const p = card.prices;
  if (finish === 'foil') return { eur: p.eur_foil, usd: p.usd_foil };
  if (finish === 'etched') return { eur: p.eur_etched ?? null, usd: p.usd_etched };
  return { eur: p.eur, usd: p.usd };
}
