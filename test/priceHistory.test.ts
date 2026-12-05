import { describe, expect, it } from 'vitest';
import { decodeDeltas, historyFrom, historyWindow, rowPrices } from '../src/prices';
import { movers, newPrices, valueChange, type InventoryItem } from '../src/inventory';
import type { ScryCard } from '../src/scryfall';
import { niceTicks, shortDate } from '../src/ui/priceChart';

describe('daily price extract', () => {
  it('reads one finish of a row, with the Card Kingdom page', () => {
    const row = { c: [1.2, 3.5], t: [1.4], k: [null, 4.99], b: [0.5], t7: [1.1], u: ['aa11', 'bb22'] };
    expect(rowPrices(row, 'nonfoil')).toEqual({
      cardmarket: 1.2,
      tcgplayer: 1.4,
      cardkingdom: null,
      ckBuylist: 0.5,
      tcg7: 1.1,
      ckLink: 'https://mtgjson.com/links/aa11',
    });
    expect(rowPrices(row, 'foil').ckLink).toBe('https://mtgjson.com/links/bb22');
    expect(rowPrices(null, 'etched').tcgplayer).toBeNull();
  });

  it('decodes delta-encoded history into prices per site', () => {
    expect(decodeDeltas([null, 120, 0, null, 5, -26])).toEqual([null, 120, 120, null, 125, 99]);
    const h = historyFrom({ from: '2026-12-01', days: 4, cards: { x: { t: [[100, 10, 0, -5]], c: [null, [50, 0, 0, 0]] } } }, 'x', 'nonfoil');
    expect(h?.series.tcgplayer).toEqual([1, 1.1, 1.1, 1.05]);
    expect(h?.series.cardmarket).toBeNull();
    expect(historyFrom({ from: '2026-12-01', days: 4, cards: { x: { c: [null, [50, 0, 0, 0]] } } }, 'x', 'foil')?.series.cardmarket).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(historyFrom({ from: '2026-12-01', days: 4, cards: {} }, 'x', 'nonfoil')).toBeNull();
  });

  it('summarises the last days of a site', () => {
    const h = { from: '2026-12-01', days: 5, series: { cardmarket: null, tcgplayer: [2, null, 3, 2.5, 4], cardkingdom: null } };
    expect(historyWindow(h, 'tcgplayer', 3)).toEqual({ from: '2026-12-03', values: [3, 2.5, 4], first: 3, last: 4, change: 1, pct: 1 / 3, low: 2.5, high: 4 });
    expect(historyWindow(h, 'tcgplayer', 90)?.change).toBe(2);
    expect(historyWindow(h, 'cardmarket', 7)).toBeNull();
  });
});

describe('prices of a new copy', () => {
  const card = { prices: { usd: '0.25', usd_foil: '1.00', usd_etched: null, eur: '0.12', eur_foil: '0.90' } } as ScryCard;
  it('takes the daily extract first and Scryfall for the rest', () => {
    const d = { cardmarket: 0.15, tcgplayer: null, cardkingdom: 0.35, ckBuylist: 0.05, tcg7: 0.2 };
    expect(newPrices(card, 'nonfoil', d)).toEqual({ prices: { cardmarket: 0.15, tcgplayer: 0.25, cardkingdom: 0.35 }, ckBuylist: 0.05, tcg7: null });
    expect(newPrices(card, 'foil', null)).toEqual({ prices: { cardmarket: 0.9, tcgplayer: 1, cardkingdom: null }, ckBuylist: null, tcg7: null });
  });
});

describe('7-day change', () => {
  const it_ = (name: string, now: number | null, then: number | null, copies = 1) =>
    ({ name, prices: { cardmarket: null, tcgplayer: now, cardkingdom: null }, tcg7: then, copies: Array.from({ length: copies }, () => ({})) }) as unknown as InventoryItem;
  const list = [it_('big', 12, 10), it_('cheap', 0.3, 0.2, 2), it_('down', 5, 6.5), it_('flat', 1, 1), it_('new', 3, null)];

  it('ranks movers by the money change of one copy', () => {
    expect(movers(list, 'up').map((m) => [m.item.name, m.change])).toEqual([
      ['big', 2],
      ['cheap', 0.1],
    ]);
    expect(movers(list, 'down').map((m) => [m.item.name, m.change, +m.pct.toFixed(3)])).toEqual([['down', -1.5, -0.231]]);
  });

  it('sums the collection change over copies priced then and now', () => {
    const v = valueChange(list)!;
    expect(v.value).toBeCloseTo(18.6);
    expect(v.change).toBe(0.7);
    expect(valueChange([it_('new', 3, null)])).toBeNull();
  });
});

describe('chart helpers', () => {
  it('picks round ticks and short dates', () => {
    expect(niceTicks(0.21, 0.29)).toEqual([0.22, 0.24, 0.26, 0.28]);
    expect(niceTicks(5, 5)).toEqual([5]);
    expect(shortDate('2026-09-06')).toBe('Sep 6');
  });
});
