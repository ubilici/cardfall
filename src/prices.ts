// Prices from the daily MTGJSON extract published next to the app (scripts/fetch-prices.mjs):
//   prices/v2/meta.json                 { date, count, history: { from, days } | null }
//   prices/v2/<first hex char>.json     { scryfallId: { c, t, k, b, t7: [normal, foil, etched], u: [CK link codes] } }
//   prices/hist/<first 2 hex chars>.json { from, days, cards: { scryfallId: { c, t, k: [day arrays per finish] } } }
// c = Cardmarket (EUR), t = TCGplayer (USD), k = Card Kingdom (USD), b = Card Kingdom buylist (USD).
// Scryfall fills in what the extract lacks (and the release date / store links of older inventory items).

import { allItems, notifyChanged, scryfallPrices, setStoreLinks, storeLinks, updatePrices, type DailyPrice, type InventoryItem, type Site } from './inventory';
import { cardsByIds, type Finish, type ScryCard } from './scryfall';

const BASE = () => new URL(`${import.meta.env.BASE_URL}prices/`, location.href).href;
const DAY = 24 * 3600 * 1000;

export interface PriceMeta {
  /** MTGJSON's date of the prices (YYYY-MM-DD). */
  date: string;
  count: number;
  /** When Cardfall published the extract (ISO 8601). */
  generatedAt?: string;
  history: { from: string; days: number } | null;
}

/** One printing in today's extract; each array is [normal, foil, etched] with trailing nulls omitted. */
export interface PriceRow {
  c?: (number | null)[];
  t?: (number | null)[];
  k?: (number | null)[];
  b?: (number | null)[];
  t7?: (number | null)[];
  u?: (string | null)[];
}

type Shard = Record<string, PriceRow>;
type HistShard = { from: string; days: number; cards: Record<string, Partial<Record<'c' | 't' | 'k', ((number | null)[] | null)[]>>> };

export const finishIndex = (f: Finish) => (f === 'foil' ? 1 : f === 'etched' ? 2 : 0);

let metaPromise: Promise<PriceMeta | null> | null = null;
const shards = new Map<string, Promise<Shard | null>>();
const histShards = new Map<string, Promise<HistShard | null>>();

const getJson = <T>(url: string, init?: RequestInit): Promise<T | null> =>
  fetch(url, init)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);

export function priceMeta(): Promise<PriceMeta | null> {
  metaPromise ??= getJson<PriceMeta>(BASE() + 'v2/meta.json').then((m) => (m?.date ? m : null));
  return metaPromise;
}

/**
 * Fetches meta.json again past every cache and forgets loaded shards when the extract changed: picks up a
 * newer daily publish while the app is open. Null when the server can't be reached (old data is kept).
 */
export async function reloadPriceMeta(): Promise<PriceMeta | null> {
  const m = await getJson<PriceMeta>(`${BASE()}v2/meta.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!m?.date) return null;
  const old = metaPromise ? await metaPromise : null;
  if (old?.date !== m.date) {
    shards.clear();
    histShards.clear();
  }
  metaPromise = Promise.resolve(m);
  return m;
}

function shard(prefix: string): Promise<Shard | null> {
  let p = shards.get(prefix);
  if (!p) {
    p = priceMeta().then((m) => (m ? getJson<Shard>(`${BASE()}v2/${prefix}.json?d=${m.date}`) : null));
    shards.set(prefix, p);
  }
  return p;
}

/** Today's extract row of a printing, or null (not in the extract, or the extract is unavailable). */
export async function priceRow(scryfallId: string): Promise<PriceRow | null> {
  const s = await shard(scryfallId[0].toLowerCase());
  return s?.[scryfallId] ?? null;
}

/** What one finish of a row holds. */
export function rowPrices(row: PriceRow | null, finish: Finish): DailyPrice & { ckLink: string | null } {
  const i = finishIndex(finish);
  const at = <T>(a: (T | null)[] | undefined): T | null => a?.[i] ?? null;
  return {
    cardmarket: at(row?.c),
    tcgplayer: at(row?.t),
    cardkingdom: at(row?.k),
    ckBuylist: at(row?.b),
    tcg7: at(row?.t7),
    ckLink: ckLink(at(row?.u)),
  };
}

/** Card Kingdom page of a printing + finish (MTGJSON redirect link). */
export const ckLink = (code: string | null | undefined) => (code ? `https://mtgjson.com/links/${code}` : null);

/**
 * Cardmarket's firewall blocks links that look like an attack ("Sorry, you have been blocked"): tracking
 * parameters (`referrer`, `utm_*`, as in Scryfall's purchase links) and quotes in the search text
 * (`Teferi's Reproach`). Keeps only the product id / search text, the latter without punctuation.
 */
export function cleanCardmarketLink(href: string): string {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return href;
  }
  if (!/(^|\.)cardmarket\.com$/.test(u.hostname)) return href;
  const keep = new URLSearchParams();
  const id = u.searchParams.get('idProduct');
  if (id && /^\d+$/.test(id)) keep.set('idProduct', id);
  const q = u.searchParams.get('searchString');
  if (q) keep.set('searchString', searchText(q));
  const qs = keep.toString();
  return `${u.origin}${u.pathname}${qs ? `?${qs}` : ''}`;
}

/** Card name as plain search words: no quotes, slashes or other punctuation ("Teferi's" → "Teferi s"). */
const searchText = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}\s,-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Fallback when there is no exact link: the store's search for the card name. */
export function searchLink(site: Site, name: string): string {
  const q = encodeURIComponent(site === 'cardmarket' ? searchText(name) : name);
  if (site === 'cardmarket') return `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${q}`;
  if (site === 'tcgplayer') return `https://www.tcgplayer.com/search/magic/product?productLineName=magic&q=${q}`;
  return `https://www.cardkingdom.com/catalog/search?search=header&filter%5Bname%5D=${q}`;
}

// ---- history ---------------------------------------------------------------------------------

/** Daily NM prices of one printing + finish per site (site currency, null = no price that day). */
export interface PriceHistory {
  /** Date of the first value (YYYY-MM-DD). */
  from: string;
  days: number;
  series: Record<Site, (number | null)[] | null>;
}

/** Inverse of the delta encoding of the history files (first price, then changes; nulls skipped). */
export function decodeDeltas(arr: (number | null)[]): (number | null)[] {
  let run: number | null = null;
  return arr.map((d) => {
    if (d == null) return null;
    run = run == null ? d : run + d;
    return run;
  });
}

export function historyFrom(h: HistShard | null, scryfallId: string, finish: Finish): PriceHistory | null {
  const card = h?.cards[scryfallId];
  if (!h || !card) return null;
  const i = finishIndex(finish);
  const series = (k: 'c' | 't' | 'k') => {
    const a = card[k]?.[i];
    return a ? decodeDeltas(a).map((v) => (v == null ? null : v / 100)) : null;
  };
  const s = { cardmarket: series('c'), tcgplayer: series('t'), cardkingdom: series('k') };
  if (!s.cardmarket && !s.tcgplayer && !s.cardkingdom) return null;
  return { from: h.from, days: h.days, series: s };
}

/** 90-day price history of a printing + finish, or null when there is none. */
export async function priceHistory(scryfallId: string, finish: Finish): Promise<PriceHistory | null> {
  const prefix = scryfallId.slice(0, 2).toLowerCase();
  let p = histShards.get(prefix);
  if (!p) {
    p = priceMeta().then((m) => (m?.history ? getJson<HistShard>(`${BASE()}hist/${prefix}.json?d=${m.date}`) : null));
    histShards.set(prefix, p);
  }
  return historyFrom(await p, scryfallId, finish);
}

// ---- inventory refresh -------------------------------------------------------------------------

let refreshing: Promise<number> | null = null;

/**
 * Refreshes prices of inventory items older than a day (or all with `force`) from the daily extract. Scryfall is
 * asked only for printings the extract lacks and for older items without a release date or store links.
 * Returns the number of printings updated.
 */
export function refreshInventoryPrices(force = false): Promise<number> {
  refreshing ??= (async () => {
    const cutoff = Date.now() - DAY;
    const stale = allItems().filter((i) => force || !i.pricesUpdatedAt || Date.parse(i.pricesUpdatedAt) < cutoff || !i.releasedAt || !i.links);
    const byId = new Map<string, InventoryItem[]>();
    for (const i of stale) byId.set(i.scryfallId, [...(byId.get(i.scryfallId) ?? []), i]);
    if (!byId.size) return 0;

    const rows = new Map<string, PriceRow | null>();
    for (const id of byId.keys()) rows.set(id, await priceRow(id));
    const needScryfall = [...byId.entries()].filter(([id, list]) => !rows.get(id) || list.some((i) => !i.releasedAt || !i.links)).map(([id]) => id);
    const cards = new Map<string, ScryCard>();
    if (needScryfall.length) for (const c of await cardsByIds(needScryfall)) cards.set(c.id, c);

    let n = 0;
    for (const id of byId.keys()) {
      const row = rows.get(id) ?? null;
      const card = cards.get(id);
      if (!row && !card) continue;
      updatePrices(
        id,
        (finish) => {
          const p = rowPrices(row, finish);
          const s = card ? scryfallPrices(card, finish) : { cardmarket: null, tcgplayer: null };
          return {
            prices: { cardmarket: p.cardmarket ?? s.cardmarket, tcgplayer: p.tcgplayer ?? s.tcgplayer, cardkingdom: p.cardkingdom },
            ckBuylist: p.ckBuylist,
            // The 7-day change only makes sense against today's extract price.
            tcg7: p.tcgplayer != null ? p.tcg7 : null,
          };
        },
        card?.released_at,
        card ? storeLinks(card) : undefined,
      );
      n++;
    }
    notifyChanged();
    return n;
  })().finally(() => (refreshing = null));
  return refreshing;
}

/** Store links of an older inventory item that has none yet (one Scryfall lookup). */
export async function fillStoreLinks(item: InventoryItem): Promise<void> {
  if (item.links) return;
  const [card] = await cardsByIds([item.scryfallId]);
  if (card) setStoreLinks(card.id, storeLinks(card));
}

/** The last `days` days of one site's history, with the numbers the chart header shows. Null without prices. */
export function historyWindow(h: PriceHistory, site: Site, days: number) {
  const all = h.series[site];
  if (!all) return null;
  const start = Math.max(0, all.length - days);
  const values = all.slice(start);
  const known = values.filter((v): v is number => v != null);
  if (!known.length) return null;
  const first = known[0];
  const last = known[known.length - 1];
  const change = Math.round((last - first) * 100) / 100;
  return {
    /** Date of values[0]. */
    from: addDays(h.from, start),
    values,
    first,
    last,
    change,
    pct: first > 0 ? change / first : 0,
    low: Math.min(...known),
    high: Math.max(...known),
  };
}

export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
