import { describe, expect, it } from 'vitest';
import { priceTier, soundPrice } from '../src/sound';
import type { ScryCard } from '../src/scryfall';

const card = (prices: Partial<ScryCard['prices']>) =>
  ({ prices: { usd: null, usd_foil: null, usd_etched: null, eur: null, eur_foil: null, ...prices } }) as ScryCard;

describe('price sounds', () => {
  it('uses TCGplayer USD, foil price for foils, then Cardmarket EUR', () => {
    expect(soundPrice(card({ usd: '0.5', eur: '3' }), 'nonfoil')).toEqual({ value: 0.5, currency: 'USD' });
    expect(soundPrice(card({ usd: '0.5', usd_foil: '12' }), 'foil')).toEqual({ value: 12, currency: 'USD' });
    expect(soundPrice(card({ eur_foil: '4' }), 'foil')).toEqual({ value: 4, currency: 'EUR' });
    expect(soundPrice(card({}), 'nonfoil')).toBeNull();
  });
  it('uses only the enabled stores; Card Kingdom from the daily extract', () => {
    const c = card({ usd: '0.5', eur: '3' });
    expect(soundPrice(c, 'nonfoil', ['cardmarket', 'cardkingdom'])).toEqual({ value: 3, currency: 'EUR' });
    expect(soundPrice(c, 'nonfoil', ['cardkingdom'], 12)).toEqual({ value: 12, currency: 'USD' });
    expect(soundPrice(c, 'nonfoil', ['cardkingdom'])).toBeNull();
  });
  it('maps thresholds as-is (no conversion)', () => {
    expect(priceTier(0.99)).toBe('coin');
    expect(priceTier(1)).toBe('cash');
    expect(priceTier(10)).toBe('cash');
    expect(priceTier(10.01)).toBe('jackpot');
    expect(priceTier(null)).toBe('none');
  });
});
