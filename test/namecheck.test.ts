import { describe, expect, it } from 'vitest';
import { cardNames, NAME_MATCH, substringDistance, titleSimilarity, titleUsable } from '../src/namecheck';

describe('name check', () => {
  it('substring distance ignores junk around the name', () => {
    expect(substringDistance('elves', 'xxelvesyy')).toBe(0);
    expect(substringDistance('elves', 'xxelvxsyy')).toBe(1);
  });

  it('accepts OCR slips and junk, rejects another card', () => {
    expect(titleSimilarity('Llanowar Elves', ['Llanowar Elves'])).toBe(1);
    expect(titleSimilarity('Llan0war Elvcs', ['Llanowar Elves'])).toBeGreaterThanOrEqual(NAME_MATCH);
    expect(titleSimilarity('ee Llanowar Elves G', ['Llanowar Elves'])).toBe(1);
    expect(titleSimilarity('Llanowar', ['Llanowar Elves'])).toBe(1); // lost a word: no contradiction
    expect(titleSimilarity('Fyndhorn Elder', ['Llanowar Elves'])).toBeLessThan(NAME_MATCH);
    expect(titleSimilarity('Shivan Dragon', ['Llanowar Elves'])).toBeLessThan(NAME_MATCH);
    // A short title is still another card's name (a token read against the card with its number).
    expect(titleSimilarity('SHARK', ["Teferi's Reproach"])).toBeLessThan(NAME_MATCH);
    expect(titleSimilarity('Elves', ['Llanowar Elves'])).toBe(1);
  });

  it('accents and punctuation do not count', () => {
    expect(titleSimilarity('Lim-Dul’s Vault', ['Lim-Dûl\'s Vault'])).toBe(1);
  });

  it('double-faced and split cards match either face', () => {
    const names = cardNames({ name: 'Delver of Secrets // Insectile Aberration', card_faces: [{ name: 'Delver of Secrets' }, { name: 'Insectile Aberration' }] });
    expect(titleSimilarity('Insectile Aberration', names)).toBe(1);
    expect(titleSimilarity('Delver of Secrets', names)).toBe(1);
  });

  it('only clear, long enough titles are compared', () => {
    expect(titleUsable('Llanowar Elves', 88)).toBe(true);
    expect(titleUsable('Llanowar Elves', 30)).toBe(false);
    expect(titleUsable('Ox', 90)).toBe(false);
  });
});
