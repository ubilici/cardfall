import { describe, expect, it } from 'vitest';
import { collectionCsv, forSaleCsv, toCsv } from '../src/csv';
import { matches, sortItems, totals, type InventoryItem } from '../src/inventory';

const item = (o: Partial<InventoryItem>): InventoryItem => ({
  key: 'k',
  scryfallId: 'sid',
  name: 'Llanowar Elves',
  set: 'dom',
  setName: 'Dominaria',
  number: '168',
  rarity: 'common',
  colors: ['G'],
  typeLine: 'Creature — Elf Druid',
  finish: 'nonfoil',
  condition: 'NM',
  copies: [],
  addedAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  prices: { cardmarket: 0.1, tcgplayer: 0.25, cardkingdom: null },
  ...o,
});
const copies = (...s: ('keep' | 'sale' | 'deck')[]) => s.map((status, n) => ({ id: String(n), status, addedAt: 'x' }));

describe('totals', () => {
  it('sums per site in native currency and splits by status', () => {
    const a = item({ copies: copies('keep', 'sale', 'sale', 'deck') });
    const b = item({ key: 'b', name: 'Ragavan', prices: { cardmarket: 50, tcgplayer: 60, cardkingdom: 70 }, copies: copies('sale') });
    const [cm, tcg, ck] = totals([a, b]);
    expect(cm.currency).toBe('EUR');
    expect(cm.total).toBeCloseTo(50.4);
    expect(cm.forSale).toBeCloseTo(50.2);
    expect(cm.keep).toBeCloseTo(0.1);
    expect(tcg.total).toBeCloseTo(61);
    expect(ck.total).toBe(70);
    expect(ck.unpriced).toBe(4);
    expect(tcg.top[0].item.name).toBe('Ragavan');
  });
});

describe('filters', () => {
  const it1 = item({ copies: copies('keep') });
  it('matches by name, colour, status and price', () => {
    expect(matches(it1, { text: 'llano' })).toBe(true);
    expect(matches(it1, { colors: ['U'] })).toBe(false);
    expect(matches(it1, { colors: ['G', 'U'] })).toBe(true);
    expect(matches(it1, { colors: ['C'] })).toBe(false);
    expect(matches(it1, { status: 'sale' })).toBe(false);
    expect(matches(it1, { minPrice: 0.2, priceSite: 'tcgplayer' })).toBe(true);
    expect(matches(it1, { minPrice: 0.2, priceSite: 'cardmarket' })).toBe(false);
    expect(matches(it1, { minPrice: 1, priceSite: 'cardkingdom' })).toBe(false);
  });
});

describe('csv', () => {
  it('escapes quotes and commas', () => {
    expect(toCsv(['a'], [['x, "y"']])).toBe('a\r\n"x, ""y"""\r\n');
  });
  it('exports moxfield with tradelist counts', () => {
    const csv = collectionCsv([item({ finish: 'foil', copies: copies('keep', 'sale') })], 'moxfield');
    expect(csv.split('\r\n')[1]).toBe('2,1,Llanowar Elves,dom,Near Mint,English,foil,168');
  });
  it('exports for-sale only', () => {
    const csv = collectionCsv([item({ copies: copies('keep', 'sale') }), item({ copies: copies('keep') })], 'manabox', (s) => s === 'sale');
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(',1,sid,near_mint,en');
  });
  it('groups for-sale rows by asking price', () => {
    const c = [
      { id: '1', status: 'sale' as const, askPrice: 2, askCurrency: 'EUR' as const, addedAt: 'x' },
      { id: '2', status: 'sale' as const, askPrice: 2, askCurrency: 'EUR' as const, addedAt: 'x' },
      { id: '3', status: 'sale' as const, askPrice: 3, askCurrency: 'USD' as const, addedAt: 'x' },
    ];
    const lines = forSaleCsv([item({ copies: c })]).trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1].startsWith('2,Llanowar Elves,DOM')).toBe(true);
    expect(lines[1]).toContain('2.00,EUR,0.10,0.25,,,sid');
  });
});

import { isInventoryItem, mergeItems } from '../src/inventory';

describe('backup merge', () => {
  it('unions copies by id and adds new entries', () => {
    const a = item({ key: 'a', copies: copies('keep', 'sale') });
    const incomingA = item({ key: 'a', copies: [...copies('keep', 'sale'), { id: 'x', status: 'deck', addedAt: 'x' }] });
    const b = item({ key: 'b', name: 'Sol Ring', copies: copies('keep') });
    const out = mergeItems([a], [incomingA, b]);
    expect(out.find((i) => i.key === 'a')!.copies.map((c) => c.id)).toEqual(['0', '1', 'x']);
    expect(out.find((i) => i.key === 'b')!.copies).toHaveLength(1);
    // inputs untouched
    expect(a.copies).toHaveLength(2);
  });
  it('validates items', () => {
    expect(isInventoryItem(item({ copies: copies('keep') }))).toBe(true);
    expect(isInventoryItem({ key: 'k' })).toBe(false);
    expect(isInventoryItem(item({ copies: [{ id: '1', status: 'lost' as never, addedAt: 'x' }] }))).toBe(false);
  });
});

import { buylistTotals } from '../src/inventory';

describe('buylist totals', () => {
  it('sums Card Kingdom buylist per status, ignoring unpriced entries', () => {
    const a = item({ ckBuylist: 0.05, copies: copies('keep', 'sale', 'sale') });
    const b = item({ key: 'b', ckBuylist: 30, copies: copies('sale', 'deck') });
    const c = item({ key: 'c', copies: copies('sale') });
    const t = buylistTotals([a, b, c]);
    expect(t.priced).toBe(true);
    expect(t.total).toBeCloseTo(60.15);
    expect(t.forSale).toBeCloseTo(30.1);
    expect(t.keep).toBeCloseTo(0.05);
    expect(t.inDeck).toBe(30);
    expect(buylistTotals([c]).priced).toBe(false);
  });
});

describe('sortItems', () => {
  const a = item({ key: 'a', name: 'Alpha', addedAt: '2026-11-01T00:00:00Z', releasedAt: '1993-08-05', prices: { cardmarket: 1, tcgplayer: 5, cardkingdom: null } });
  const b = item({
    key: 'b',
    name: 'Bravo',
    addedAt: '2026-10-01T00:00:00Z',
    // An extra copy added later makes it the most recently added.
    copies: [{ id: '1', status: 'keep', addedAt: '2026-12-02T00:00:00Z' }],
    releasedAt: '2024-02-09',
    prices: { cardmarket: 20, tcgplayer: null, cardkingdom: null },
  });
  const c = item({ key: 'c', name: 'Charlie', addedAt: '2026-11-15T00:00:00Z', prices: { cardmarket: null, tcgplayer: null, cardkingdom: 3 } });
  const keys = (k: Parameters<typeof sortItems>[1]) => sortItems([a, b, c], k).map((i) => i.key).join('');

  it('sorts by when a copy was last added', () => {
    expect(keys('added-desc')).toBe('bca');
    expect(keys('added-asc')).toBe('acb');
  });
  it('sorts by the headline price (TCGplayer, else Cardmarket), unpriced last', () => {
    expect(keys('price-desc')).toBe('bac');
    expect(keys('price-asc')).toBe('abc');
  });
  it('sorts by release date, unknown last', () => {
    expect(keys('release-desc')).toBe('bac');
    expect(keys('release-asc')).toBe('abc');
  });
  it('sorts by name and leaves the input untouched', () => {
    const list = [c, a, b];
    expect(sortItems(list, 'name').map((i) => i.key)).toEqual(['a', 'b', 'c']);
    expect(list.map((i) => i.key)).toEqual(['c', 'a', 'b']);
  });
});
