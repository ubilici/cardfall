// Prices: Scryfall (Cardmarket EUR, TCGplayer USD) + Card Kingdom USD from the daily MTGJSON extract
// published next to the app (prices/ck/<first hex char of scryfall id>.json). Refreshed ≤ once a day.

import { allItems, notifyChanged, scryfallPrices, updatePrices } from './inventory';
import { cardsByIds, type Finish } from './scryfall';

const CK_BASE = () => new URL(`${import.meta.env.BASE_URL}prices/ck/`, location.href).href;
const DAY = 24 * 3600 * 1000;

interface CkMeta {
  date: string;
  count: number;
}

/** [retail normal, foil, etched, buylist normal, foil, etched]; trailing nulls are omitted. */
type CkShard = Record<string, (number | null)[]>;

const finishIndex = (f: Finish) => (f === 'foil' ? 1 : f === 'etched' ? 2 : 0);

let metaPromise: Promise<CkMeta | null> | null = null;
const shards = new Map<string, Promise<CkShard | null>>();

export function ckMeta(): Promise<CkMeta | null> {
  metaPromise ??= fetch(CK_BASE() + 'meta.json')
    .then((r) => (r.ok ? (r.json() as Promise<CkMeta>) : null))
    .catch(() => null);
  return metaPromise;
}

function shard(prefix: string): Promise<CkShard | null> {
  let p = shards.get(prefix);
  if (!p) {
    p = ckMeta().then((m) =>
      m
        ? fetch(`${CK_BASE()}${prefix}.json?d=${m.date}`)
            .then((r) => (r.ok ? (r.json() as Promise<CkShard>) : null))
            .catch(() => null)
        : null,
    );
    shards.set(prefix, p);
  }
  return p;
}

/** Card Kingdom retail (NM) price in USD for a printing + finish, or null. */
export async function ckPrice(scryfallId: string, finish: Finish): Promise<number | null> {
  return (await ckPrices(scryfallId, finish)).retail;
}

/** Card Kingdom retail (what CK sells it for) and buylist (what CK pays), USD, NM. */
export async function ckPrices(scryfallId: string, finish: Finish): Promise<{ retail: number | null; buylist: number | null }> {
  const s = await shard(scryfallId[0].toLowerCase());
  const row = s?.[scryfallId];
  const i = finishIndex(finish);
  return { retail: row?.[i] ?? null, buylist: row?.[3 + i] ?? null };
}

let refreshing: Promise<number> | null = null;

/** Refreshes prices of inventory items older than a day (or all with `force`). Returns updated printing count. */
export function refreshInventoryPrices(force = false): Promise<number> {
  refreshing ??= (async () => {
    const cutoff = Date.now() - DAY;
    // Items without a release date (added before sorting by it existed) are fetched once to fill it in.
    const stale = allItems().filter((i) => force || !i.pricesUpdatedAt || Date.parse(i.pricesUpdatedAt) < cutoff || !i.releasedAt);
    const ids = [...new Set(stale.map((i) => i.scryfallId))];
    if (!ids.length) return 0;
    const cards = await cardsByIds(ids);
    for (const card of cards) {
      const ck = {
        nonfoil: await ckPrices(card.id, 'nonfoil'),
        foil: await ckPrices(card.id, 'foil'),
        etched: await ckPrices(card.id, 'etched'),
      };
      updatePrices(
        card.id,
        (finish) => ({
          prices: { ...scryfallPrices(card, finish), cardkingdom: ck[finish].retail },
          ckBuylist: ck[finish].buylist,
        }),
        card.released_at,
      );
    }
    notifyChanged();
    return cards.length;
  })().finally(() => (refreshing = null));
  return refreshing;
}
