// Inventory: one item per (printing, finish, condition); each physical copy has its own status.
// Stored in IndexedDB, mirrored in memory (collections of a few thousand items filter instantly).

import { clear, createStore, del, entries as idbEntries, set, setMany } from 'idb-keyval';
import { cardColors, cardImage, type Finish, type ScryCard } from './scryfall';

export type Condition = 'NM' | 'LP' | 'MP' | 'HP' | 'DMG';
export type CopyStatus = 'keep' | 'sale' | 'deck';
export type Currency = 'EUR' | 'USD';
export type Site = 'cardmarket' | 'tcgplayer' | 'cardkingdom';

export const CONDITIONS: Condition[] = ['NM', 'LP', 'MP', 'HP', 'DMG'];
export const STATUSES: CopyStatus[] = ['keep', 'sale', 'deck'];
export const STATUS_LABEL: Record<CopyStatus, string> = { keep: 'Keep', sale: 'For sale', deck: 'In deck' };
export const SITES: { id: Site; name: string; currency: Currency }[] = [
  { id: 'cardmarket', name: 'Cardmarket', currency: 'EUR' },
  { id: 'tcgplayer', name: 'TCGplayer', currency: 'USD' },
  { id: 'cardkingdom', name: 'Card Kingdom', currency: 'USD' },
];
export const ALL_SITES: Site[] = SITES.map((s) => s.id);
/** Order in which a single "headline" price is picked (list rows, price sort, price sound). */
const HEADLINE_ORDER: Site[] = ['tcgplayer', 'cardmarket', 'cardkingdom'];
const siteCurrency = (site: Site) => SITES.find((s) => s.id === site)!.currency;

/** The first price of the enabled stores in headline order (TCGplayer, Cardmarket, Card Kingdom). */
export function headlinePrice(prices: Partial<SitePrices>, sites: readonly Site[] = ALL_SITES): { site: Site; value: number; currency: Currency } | null {
  for (const site of HEADLINE_ORDER) {
    const v = prices[site];
    if (sites.includes(site) && v != null) return { site, value: v, currency: siteCurrency(site) };
  }
  return null;
}

export interface Copy {
  id: string;
  status: CopyStatus;
  askPrice?: number;
  askCurrency?: Currency;
  addedAt: string;
}

/** NM prices per site for this item's finish (null = no price). */
export type SitePrices = Record<Site, number | null>;

export interface InventoryItem {
  key: string;
  scryfallId: string;
  name: string;
  set: string;
  setName: string;
  number: string;
  rarity: string;
  colors: string[];
  typeLine: string;
  image?: string;
  finish: Finish;
  condition: Condition;
  copies: Copy[];
  addedAt: string;
  updatedAt: string;
  prices: SitePrices;
  /** What Card Kingdom pays for one NM copy (USD), from its buylist. */
  ckBuylist?: number | null;
  pricesUpdatedAt?: string;
  /** Release date of the printing (Scryfall `released_at`, YYYY-MM-DD); filled on the next price refresh for older items. */
  releasedAt?: string;
  /** TCGplayer NM price 7 days before the price date (from the daily MTGJSON extract), for the 7-day change. */
  tcg7?: number | null;
  /** Store pages of this printing (from Scryfall), for the Go buttons. */
  links?: StoreLinks;
}

/** Store pages of a printing; Card Kingdom comes from the daily MTGJSON extract (finish specific). */
export interface StoreLinks {
  cardmarket?: string;
  tcgplayer?: string;
}

export const storeLinks = (card: ScryCard): StoreLinks => ({
  cardmarket: card.purchase_uris?.cardmarket,
  tcgplayer: card.purchase_uris?.tcgplayer,
});

export const itemKey = (scryfallId: string, finish: Finish, condition: Condition) => `${scryfallId}|${finish}|${condition}`;

const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v));

/** Scryfall NM prices for a finish (Card Kingdom comes from MTGJSON, merged separately). */
export function scryfallPrices(card: ScryCard, finish: Finish): Pick<SitePrices, 'cardmarket' | 'tcgplayer'> {
  const p = card.prices;
  if (finish === 'foil') return { cardmarket: num(p.eur_foil), tcgplayer: num(p.usd_foil) };
  if (finish === 'etched') return { cardmarket: num(p.eur_etched), tcgplayer: num(p.usd_etched) };
  return { cardmarket: num(p.eur), tcgplayer: num(p.usd) };
}

const store = createStore('cardfall-inventory', 'items');
let items = new Map<string, InventoryItem>();
const listeners = new Set<() => void>();
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function emit() {
  listeners.forEach((l) => l());
}

export function onInventoryChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function loadInventory() {
  const all = (await idbEntries(store)) as [string, InventoryItem][];
  items = new Map(all.map(([k, v]) => [k, v]));
  emit();
}

function save(item: InventoryItem) {
  item.updatedAt = new Date().toISOString();
  if (item.copies.length === 0) {
    items.delete(item.key);
    del(item.key, store).catch((e) => console.warn('inventory delete failed', e));
  } else {
    items.set(item.key, item);
    set(item.key, item, store).catch((e) => console.warn('inventory save failed', e));
  }
}

export function allItems(): InventoryItem[] {
  return [...items.values()];
}

/** Finds the entry holding a copy (keys change when condition/finish are edited; copy ids don't). */
export function findCopy(copyId: string): InventoryItem | undefined {
  for (const i of items.values()) if (i.copies.some((c) => c.id === copyId)) return i;
  return undefined;
}

export function getItem(key: string) {
  return items.get(key);
}

export interface AddOptions {
  finish: Finish;
  condition?: Condition;
  status?: CopyStatus;
  /** Prices from the daily extract (null / missing: Scryfall only, Card Kingdom unknown). */
  daily?: DailyPrice | null;
}

/** One printing + finish in the daily MTGJSON extract (see src/prices.ts rowPrices). */
export interface DailyPrice {
  cardmarket: number | null;
  tcgplayer: number | null;
  cardkingdom: number | null;
  ckBuylist: number | null;
  tcg7: number | null;
  ckLink?: string | null;
}

/** Prices of a copy being added: the daily extract first (same source as the refresh and the history), Scryfall for what it lacks. */
export function newPrices(card: ScryCard, finish: Finish, d: DailyPrice | null | undefined, old?: InventoryItem) {
  const s = scryfallPrices(card, finish);
  return {
    prices: {
      cardmarket: d?.cardmarket ?? s.cardmarket,
      tcgplayer: d?.tcgplayer ?? s.tcgplayer,
      cardkingdom: d?.cardkingdom ?? old?.prices.cardkingdom ?? null,
    },
    ckBuylist: d?.ckBuylist ?? old?.ckBuylist ?? null,
    tcg7: d ? (d.tcgplayer != null ? d.tcg7 : null) : (old?.tcg7 ?? null),
  };
}

/** Adds one copy; returns a handle for undo. */
export function addCopy(card: ScryCard, o: AddOptions): { key: string; copyId: string } {
  const condition = o.condition ?? 'NM';
  const key = itemKey(card.id, o.finish, condition);
  const now = new Date().toISOString();
  const existing = items.get(key);
  const item: InventoryItem = existing ?? {
    key,
    scryfallId: card.id,
    name: card.name,
    set: card.set,
    setName: card.set_name,
    number: card.collector_number,
    rarity: card.rarity,
    colors: cardColors(card),
    typeLine: card.type_line ?? '',
    image: cardImage(card, 'small'),
    finish: o.finish,
    condition,
    copies: [],
    addedAt: now,
    updatedAt: now,
    ...newPrices(card, o.finish, o.daily),
    pricesUpdatedAt: now,
    releasedAt: card.released_at,
    links: storeLinks(card),
  };
  if (existing) {
    item.links = storeLinks(card);
    Object.assign(item, newPrices(card, o.finish, o.daily, item));
    item.pricesUpdatedAt = now;
    item.releasedAt ??= card.released_at;
  }
  const copy: Copy = { id: newId(), status: o.status ?? 'keep', addedAt: now };
  item.copies = [...item.copies, copy];
  save(item);
  emit();
  return { key, copyId: copy.id };
}

/** Bulk add from an import: `qty` copies, the first `forSale` of them marked for sale. One save. */
export function addImported(
  card: ScryCard,
  o: { finish: Finish; condition: Condition; qty: number; forSale: number; daily?: DailyPrice | null },
) {
  const key = itemKey(card.id, o.finish, o.condition);
  const now = new Date().toISOString();
  const existing = items.get(key);
  const base = existing ?? {
    key,
    scryfallId: card.id,
    name: card.name,
    set: card.set,
    setName: card.set_name,
    number: card.collector_number,
    rarity: card.rarity,
    colors: cardColors(card),
    typeLine: card.type_line ?? '',
    image: cardImage(card, 'small'),
    finish: o.finish,
    condition: o.condition,
    copies: [],
    addedAt: now,
    updatedAt: now,
    prices: { cardmarket: null, tcgplayer: null, cardkingdom: null },
  };
  const copies: Copy[] = Array.from({ length: o.qty }, (_, i) => ({ id: newId(), status: i < o.forSale ? 'sale' : 'keep', addedAt: now }));
  save({
    ...base,
    copies: [...base.copies, ...copies],
    ...newPrices(card, o.finish, o.daily, existing),
    pricesUpdatedAt: now,
    releasedAt: base.releasedAt ?? card.released_at,
    links: storeLinks(card),
  });
}

/** Adds another copy to an existing entry (same printing, finish, condition). */
export function addCopyLike(key: string, status: CopyStatus = 'keep') {
  const item = items.get(key);
  if (!item) return;
  save({ ...item, copies: [...item.copies, { id: newId(), status, addedAt: new Date().toISOString() }] });
  emit();
}

export function removeCopy(key: string, copyId: string) {
  const item = items.get(key);
  if (!item) return;
  save({ ...item, copies: item.copies.filter((c) => c.id !== copyId) });
  emit();
}

export function updateCopy(key: string, copyId: string, patch: Partial<Copy>) {
  const item = items.get(key);
  if (!item) return;
  save({ ...item, copies: item.copies.map((c) => (c.id === copyId ? { ...c, ...patch } : c)) });
  emit();
}

/** Moves all copies to another condition (merging with an existing item of that condition). */
export function setCondition(key: string, condition: Condition) {
  const item = items.get(key);
  if (!item || item.condition === condition) return;
  const newKey = itemKey(item.scryfallId, item.finish, condition);
  const target = items.get(newKey);
  save({ ...item, copies: [] });
  save(target ? { ...target, copies: [...target.copies, ...item.copies] } : { ...item, key: newKey, condition });
  emit();
}

/** Changes foil/non-foil of all copies. Prices of the new finish are fetched on the next refresh. */
export function setFinish(key: string, finish: Finish): string {
  const item = items.get(key);
  if (!item || item.finish === finish) return key;
  const newKey = itemKey(item.scryfallId, finish, item.condition);
  const target = items.get(newKey);
  save({ ...item, copies: [] });
  save(
    target
      ? { ...target, copies: [...target.copies, ...item.copies] }
      : { ...item, key: newKey, finish, prices: { cardmarket: null, tcgplayer: null, cardkingdom: null }, ckBuylist: null, pricesUpdatedAt: undefined },
  );
  emit();
  return newKey;
}

export function deleteItem(key: string) {
  const item = items.get(key);
  if (item) save({ ...item, copies: [] });
  emit();
}

export interface PriceUpdate {
  prices: Partial<SitePrices>;
  ckBuylist?: number | null;
  tcg7?: number | null;
}

/** Applies refreshed prices to every item of a printing. */
export function updatePrices(
  scryfallId: string,
  update: (finish: Finish) => PriceUpdate,
  releasedAt?: string,
  links?: StoreLinks,
) {
  const now = new Date().toISOString();
  for (const item of items.values()) {
    if (item.scryfallId !== scryfallId) continue;
    const u = update(item.finish);
    save({
      ...item,
      prices: { ...item.prices, ...u.prices },
      ckBuylist: u.ckBuylist !== undefined ? u.ckBuylist : item.ckBuylist,
      tcg7: u.tcg7 !== undefined ? u.tcg7 : item.tcg7,
      pricesUpdatedAt: now,
      releasedAt: releasedAt ?? item.releasedAt,
      links: links ?? item.links,
    });
  }
}

/** Stores the store links of a printing (older items had none). */
export function setStoreLinks(scryfallId: string, links: StoreLinks) {
  for (const item of items.values()) if (item.scryfallId === scryfallId) save({ ...item, links });
  emit();
}

// ---- sorting ---------------------------------------------------------------------------

export type SortKey = 'added-desc' | 'added-asc' | 'price-desc' | 'price-asc' | 'release-desc' | 'release-asc' | 'name';

export const SORT_LABEL: Record<SortKey, string> = {
  'added-desc': 'Recently added',
  'added-asc': 'Oldest added',
  'price-desc': 'Price: high to low',
  'price-asc': 'Price: low to high',
  'release-desc': 'Release: newest',
  'release-asc': 'Release: oldest',
  name: 'Name A–Z',
};

/** When a copy of this printing was last added (ISO). */
const lastAdded = (i: InventoryItem) => i.copies.reduce((m, c) => (/^\d{4}-/.test(c.addedAt) && c.addedAt > m ? c.addedAt : m), i.addedAt);
/** Sorted copy of `list`. Items without a price or release date go last either way; ties by name. Price sorts use
 * the headline price of the enabled stores, as shown in the list. */
export function sortItems(list: InventoryItem[], key: SortKey, sites: readonly Site[] = ALL_SITES): InventoryItem[] {
  const price = (i: InventoryItem) => headlinePrice(i.prices, sites)?.value;
  const byName = (a: InventoryItem, b: InventoryItem) => a.name.localeCompare(b.name) || a.set.localeCompare(b.set);
  const nullsLast = <T>(get: (i: InventoryItem) => T | null | undefined, cmp: (a: T, b: T) => number) => (a: InventoryItem, b: InventoryItem) => {
    const x = get(a),
      y = get(b);
    if (x == null || y == null) return x == null && y == null ? byName(a, b) : x == null ? 1 : -1;
    return cmp(x, y) || byName(a, b);
  };
  const str = (desc: boolean) => (a: string, b: string) => (desc ? b.localeCompare(a) : a.localeCompare(b));
  const cmp: Record<SortKey, (a: InventoryItem, b: InventoryItem) => number> = {
    'added-desc': (a, b) => lastAdded(b).localeCompare(lastAdded(a)) || byName(a, b),
    'added-asc': (a, b) => lastAdded(a).localeCompare(lastAdded(b)) || byName(a, b),
    'price-desc': nullsLast(price, (x, y) => y - x),
    'price-asc': nullsLast(price, (x, y) => x - y),
    'release-desc': nullsLast((i) => i.releasedAt, str(true)),
    'release-asc': nullsLast((i) => i.releasedAt, str(false)),
    name: byName,
  };
  return [...list].sort(cmp[key]);
}

/** Is this a plausible inventory item (from a backup file)? */
export function isInventoryItem(x: unknown): x is InventoryItem {
  const i = x as InventoryItem;
  return (
    !!i &&
    typeof i.key === 'string' &&
    typeof i.scryfallId === 'string' &&
    typeof i.name === 'string' &&
    Array.isArray(i.copies) &&
    i.copies.every((c) => c && typeof c.id === 'string' && STATUSES.includes(c.status)) &&
    ['nonfoil', 'foil', 'etched'].includes(i.finish) &&
    CONDITIONS.includes(i.condition)
  );
}

/**
 * Merges imported items into existing ones: same entry key → union of copies (by copy id,
 * the existing copy wins); new entries are added as they are.
 */
export function mergeItems(existing: InventoryItem[], incoming: InventoryItem[]): InventoryItem[] {
  const byKey = new Map(existing.map((i) => [i.key, { ...i, copies: [...i.copies] }]));
  for (const inc of incoming) {
    const cur = byKey.get(inc.key);
    if (!cur) {
      byKey.set(inc.key, { ...inc, copies: [...inc.copies] });
      continue;
    }
    const ids = new Set(cur.copies.map((c) => c.id));
    cur.copies.push(...inc.copies.filter((c) => !ids.has(c.id)));
    if (!cur.pricesUpdatedAt || (inc.pricesUpdatedAt && inc.pricesUpdatedAt > cur.pricesUpdatedAt)) {
      cur.prices = inc.prices;
      cur.pricesUpdatedAt = inc.pricesUpdatedAt;
    }
  }
  return [...byKey.values()].filter((i) => i.copies.length);
}

/** Replaces (or merges into) the whole inventory. Returns the resulting number of copies. */
export async function importItems(incoming: InventoryItem[], mode: 'merge' | 'replace'): Promise<number> {
  const next = mode === 'replace' ? incoming.filter((i) => i.copies.length) : mergeItems(allItems(), incoming);
  await clear(store);
  await setMany(next.map((i) => [i.key, i] as [string, InventoryItem]), store);
  items = new Map(next.map((i) => [i.key, i]));
  emit();
  return next.reduce((n, i) => n + i.copies.length, 0);
}

export function notifyChanged() {
  emit();
}

// ---- queries ------------------------------------------------------------------------

export const statusCount = (item: InventoryItem, s: CopyStatus) => item.copies.filter((c) => c.status === s).length;

export interface Filter {
  text?: string;
  /** W U B R G, C = colourless, M = multicolour. Item matches if it matches any selected. */
  colors?: string[];
  set?: string;
  rarity?: string;
  status?: CopyStatus;
  priceSite?: Site;
  minPrice?: number;
  maxPrice?: number;
}

export function matches(item: InventoryItem, f: Filter): boolean {
  if (f.text) {
    const t = f.text.toLowerCase();
    if (!item.name.toLowerCase().includes(t) && !item.typeLine.toLowerCase().includes(t)) return false;
  }
  if (f.colors?.length) {
    const ok = f.colors.some((c) => (c === 'C' ? item.colors.length === 0 : c === 'M' ? item.colors.length > 1 : item.colors.includes(c)));
    if (!ok) return false;
  }
  if (f.set && item.set !== f.set.toLowerCase()) return false;
  if (f.rarity && item.rarity !== f.rarity) return false;
  if (f.status && !item.copies.some((c) => c.status === f.status)) return false;
  if (f.minPrice != null || f.maxPrice != null) {
    const p = item.prices[f.priceSite ?? 'tcgplayer'];
    if (p == null) return false;
    if (f.minPrice != null && p < f.minPrice) return false;
    if (f.maxPrice != null && p > f.maxPrice) return false;
  }
  return true;
}

export interface SiteTotals {
  site: Site;
  currency: Currency;
  total: number;
  forSale: number;
  keep: number;
  inDeck: number;
  /** Copies without a price on this site. */
  unpriced: number;
  top: { item: InventoryItem; price: number }[];
}

/** Totals per enabled site in that site's own currency — never summed across currencies. */
export function totals(list: InventoryItem[], sites: readonly Site[] = ALL_SITES): SiteTotals[] {
  return SITES.filter((s) => sites.includes(s.id)).map(({ id, currency }) => {
    const t: SiteTotals = { site: id, currency, total: 0, forSale: 0, keep: 0, inDeck: 0, unpriced: 0, top: [] };
    const priced: { item: InventoryItem; price: number }[] = [];
    for (const item of list) {
      const p = item.prices[id];
      if (p == null) {
        t.unpriced += item.copies.length;
        continue;
      }
      priced.push({ item, price: p });
      for (const c of item.copies) {
        t.total += p;
        if (c.status === 'sale') t.forSale += p;
        else if (c.status === 'keep') t.keep += p;
        else t.inDeck += p;
      }
    }
    t.top = priced.sort((a, b) => b.price - a.price).slice(0, 10);
    return t;
  });
}

/** Card Kingdom buylist value (USD) per status; `priced` = whether any copy has a buylist price. */
export function buylistTotals(list: InventoryItem[]) {
  const t = { total: 0, forSale: 0, keep: 0, inDeck: 0, priced: false };
  for (const item of list) {
    const p = item.ckBuylist;
    if (p == null) continue;
    t.priced = true;
    for (const c of item.copies) {
      t.total += p;
      if (c.status === 'sale') t.forSale += p;
      else if (c.status === 'keep') t.keep += p;
      else t.inDeck += p;
    }
  }
  return t;
}

export function formatMoney(v: number | null | undefined, currency: Currency): string {
  if (v == null) return '—';
  const s = v.toFixed(2);
  return currency === 'USD' ? `$${s}` : `${s} €`;
}

// ---- 7-day change (TCGplayer) --------------------------------------------------------------

export interface Mover {
  item: InventoryItem;
  price: number;
  /** Change of one copy over 7 days (USD). */
  change: number;
  /** Change relative to the price 7 days ago (0.05 = +5 %). */
  pct: number;
}

/** Items whose TCGplayer price changed over the last 7 days, biggest money change first (per copy). */
export function movers(list: InventoryItem[], dir: 'up' | 'down', limit = 20): Mover[] {
  const out: Mover[] = [];
  for (const item of list) {
    const now = item.prices.tcgplayer;
    const then = item.tcg7;
    if (now == null || then == null || !item.copies.length) continue;
    const change = Math.round((now - then) * 100) / 100;
    if (dir === 'up' ? change <= 0 : change >= 0) continue;
    out.push({ item, price: now, change, pct: then > 0 ? change / then : 0 });
  }
  return out.sort((a, b) => (dir === 'up' ? b.change - a.change : a.change - b.change) || a.item.name.localeCompare(b.item.name)).slice(0, limit);
}

/**
 * TCGplayer value of the copies that have a price now and 7 days ago, and its change. `copies` picks which
 * copies count (e.g. one status). Null when no copy has both prices.
 */
export function valueChange(list: InventoryItem[], copies: (i: InventoryItem) => number = (i) => i.copies.length) {
  let value = 0;
  let before = 0;
  let n = 0;
  for (const item of list) {
    const now = item.prices.tcgplayer;
    const then = item.tcg7;
    const q = copies(item);
    if (now == null || then == null || !q) continue;
    value += now * q;
    before += then * q;
    n += q;
  }
  if (!n) return null;
  const change = Math.round((value - before) * 100) / 100;
  return { value, change, pct: before > 0 ? change / before : 0 };
}
