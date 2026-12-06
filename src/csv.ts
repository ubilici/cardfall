// CSV exports for collection managers + a for-sale list.
// Column names follow each site's own export format so their importers recognise them.

import type { Condition, Currency, InventoryItem } from './inventory';
import { ALL_SITES, SITES, type Site } from './inventory';

export type CsvFormat = 'moxfield' | 'archidekt' | 'manabox';

export const CSV_FORMATS: { id: CsvFormat; name: string }[] = [
  { id: 'moxfield', name: 'Moxfield' },
  { id: 'archidekt', name: 'Archidekt' },
  { id: 'manabox', name: 'ManaBox' },
];

function cell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const MOXFIELD_CONDITION: Record<Condition, string> = {
  NM: 'Near Mint',
  LP: 'Lightly Played',
  MP: 'Moderately Played',
  HP: 'Heavily Played',
  DMG: 'Damaged',
};
const MANABOX_CONDITION: Record<Condition, string> = {
  NM: 'near_mint',
  LP: 'lightly_played',
  MP: 'moderately_played',
  HP: 'heavily_played',
  DMG: 'damaged',
};
const ARCHIDEKT_CONDITION: Record<Condition, string> = { NM: 'NM', LP: 'LP', MP: 'MP', HP: 'HP', DMG: 'D' };

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Collection export. `only` restricts to copies with a status (e.g. for-sale only). */
export function collectionCsv(items: InventoryItem[], format: CsvFormat, filter: (status: string) => boolean = () => true): string {
  const rows = items
    .map((i) => ({ i, qty: i.copies.filter((c) => filter(c.status)).length, trade: i.copies.filter((c) => c.status === 'sale').length }))
    .filter((r) => r.qty > 0);
  switch (format) {
    case 'moxfield':
      return toCsv(
        ['Count', 'Tradelist Count', 'Name', 'Edition', 'Condition', 'Language', 'Foil', 'Collector Number'],
        rows.map(({ i, qty, trade }) => [
          qty,
          Math.min(trade, qty),
          i.name,
          i.set,
          MOXFIELD_CONDITION[i.condition],
          'English',
          i.finish === 'nonfoil' ? '' : i.finish,
          i.number,
        ]),
      );
    case 'archidekt':
      return toCsv(
        ['Quantity', 'Name', 'Finish', 'Condition', 'Date Added', 'Language', 'Edition Code', 'Collector Number', 'Scryfall ID'],
        rows.map(({ i, qty }) => [
          qty,
          i.name,
          i.finish === 'nonfoil' ? 'Normal' : capital(i.finish),
          ARCHIDEKT_CONDITION[i.condition],
          i.addedAt.slice(0, 10),
          'EN',
          i.set,
          i.number,
          i.scryfallId,
        ]),
      );
    case 'manabox':
      return toCsv(
        ['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'Scryfall ID', 'Condition', 'Language'],
        rows.map(({ i, qty }) => [
          i.name,
          i.set.toUpperCase(),
          i.setName,
          i.number,
          i.finish === 'nonfoil' ? 'normal' : i.finish,
          i.rarity,
          qty,
          i.scryfallId,
          MANABOX_CONDITION[i.condition],
          'en',
        ]),
      );
  }
}

/** For-sale list: one row per asking price, with each enabled market's NM price for reference. */
export function forSaleCsv(items: InventoryItem[], sites: readonly Site[] = ALL_SITES): string {
  const markets = SITES.filter((s) => sites.includes(s.id));
  const ck = sites.includes('cardkingdom');
  const rows: unknown[][] = [];
  for (const i of items) {
    const groups = new Map<string, { qty: number; price?: number; currency?: Currency }>();
    for (const c of i.copies) {
      if (c.status !== 'sale') continue;
      const k = `${c.askPrice ?? ''}|${c.askCurrency ?? ''}`;
      const g = groups.get(k) ?? { qty: 0, price: c.askPrice, currency: c.askCurrency };
      g.qty++;
      groups.set(k, g);
    }
    for (const g of groups.values()) {
      rows.push([
        g.qty,
        i.name,
        i.set.toUpperCase(),
        i.setName,
        i.number,
        i.finish,
        i.condition,
        g.price?.toFixed(2) ?? '',
        g.price != null ? g.currency ?? 'EUR' : '',
        ...markets.map((s) => i.prices[s.id]?.toFixed(2) ?? ''),
        ...(ck ? [i.ckBuylist?.toFixed(2) ?? ''] : []),
        i.scryfallId,
      ]);
    }
  }
  return toCsv(
    [
      'Quantity',
      'Name',
      'Set',
      'Set Name',
      'Collector Number',
      'Finish',
      'Condition',
      'Asking Price',
      'Asking Currency',
      ...markets.map((s) => `${s.name} ${s.currency}`),
      ...(ck ? ['Card Kingdom Buylist USD'] : []),
      'Scryfall ID',
    ],
    rows,
  );
}
