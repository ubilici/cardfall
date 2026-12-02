import { describe, expect, it } from 'vitest';
import { cleanTitle, parseCollectorText, setCodeVariants } from '../src/parse';

const SETS = new Set(['dom', 'mom', 'm19', 'woe', 'sld', 'one', '2x2', 'ltr', 'neo', 'mh2', 'plst', 'otj', 'blb']);

describe('parseCollectorText', () => {
  it('reads classic M15-era layout with slash total', () => {
    const p = parseCollectorText('123/280 R\nDOM • EN  Seb McKinnon', SETS);
    expect(p.collectorNumber).toBe('123');
    expect(p.printedTotal).toBe(280);
    expect(p.rarity).toBe('R');
    expect(p.setCandidates[0]).toBe('dom');
    expect(p.lang).toBe('EN');
    expect(p.foil).toBe(false);
  });

  it('reads newer layout with leading zeros and no total', () => {
    const p = parseCollectorText('0123 U\nWOE • EN Artist Name', SETS);
    expect(p.numberCandidates).toEqual(['123']);
    expect(p.rarity).toBe('U');
    expect(p.setCandidates[0]).toBe('woe');
  });

  it('reads rarity-first layout', () => {
    const p = parseCollectorText('R 0045\nOTJ • EN', SETS);
    expect(p.collectorNumber).toBe('45');
    expect(p.rarity).toBe('R');
    expect(p.setCandidates).toEqual(['otj']);
  });

  it('detects foil star', () => {
    const p = parseCollectorText('0201 M\nMOM ★ EN', SETS);
    expect(p.foil).toBe(true);
    expect(p.setCandidates[0]).toBe('mom');
    // '*' is what OCR often makes of a plain bullet: not evidence of foil
    const q = parseCollectorText('0201 M\nMOM * EN', SETS);
    expect(q.foil).toBeUndefined();
  });

  it('fixes OCR digit/letter confusion in set code and number', () => {
    const p = parseCollectorText('O1O7 R\nD0M • EN', SETS);
    expect(p.collectorNumber).toBe('107');
    expect(p.setCandidates[0]).toBe('dom');
    const q = parseCollectorText('0034 C\nMI9 • EN', SETS);
    expect(q.setCandidates).toContain('m19');
  });

  it('handles set codes containing digits', () => {
    const p = parseCollectorText('0312 R\n2X2 • EN', SETS);
    expect(p.setCandidates[0]).toBe('2x2');
    expect(p.collectorNumber).toBe('312');
  });

  it('handles glued separator', () => {
    const p = parseCollectorText('0012 C\nNEO•EN', SETS);
    expect(p.setCandidates[0]).toBe('neo');
    expect(p.foil).toBe(false);
  });

  it('handles bullet read as a letter', () => {
    const p = parseCollectorText('0012 C\nNEO e EN John Doe', SETS);
    expect(p.setCandidates[0]).toBe('neo');
    expect(p.lang).toBe('EN');
  });

  it('keeps lowercase promo suffix as candidate', () => {
    const p = parseCollectorText('0123p R\nSLD • EN', SETS);
    expect(p.numberCandidates).toEqual(['123p', '123']);
    expect(p.setCandidates[0]).toBe('sld');
  });

  it('ignores digits in the artist name area', () => {
    const p = parseCollectorText('0077 U\nLTR • EN Artist 42', SETS);
    expect(p.collectorNumber).toBe('77');
  });

  it('returns raw set code when unknown sets', () => {
    const p = parseCollectorText('0005 C\nXYZ • DE');
    expect(p.setCandidates).toEqual(['xyz']);
    expect(p.lang).toBe('DE');
  });

  it('returns nothing on garbage', () => {
    const p = parseCollectorText('~~ ,, ..', SETS);
    expect(p.setCandidates).toEqual([]);
    expect(p.numberCandidates).toEqual([]);
  });
});

describe('setCodeVariants', () => {
  it('includes original first', () => {
    expect(setCodeVariants('D0M')[0]).toBe('D0M');
    expect(setCodeVariants('D0M')).toContain('DOM');
  });
});

describe('cleanTitle', () => {
  it('strips mana symbol junk', () => {
    expect(cleanTitle('Wrath of God 2W')).toBe('Wrath of God');
    expect(cleanTitle('~ Llanowar Elves ©\n')).toBe('Llanowar Elves');
  });
});

describe('glued OCR output', () => {
  it('splits set+lang+artist without spaces', () => {
    const p = parseCollectorText('0168C\nDOMENKevWalker', SETS);
    expect(p.collectorNumber).toBe('168');
    expect(p.rarity).toBe('C');
    expect(p.setCandidates[0]).toBe('dom');
    expect(p.lang).toBe('EN');
  });
  it('handles OCR misread of set when glued', () => {
    const p = parseCollectorText('0168C\nDONENKevWalker', SETS);
    expect(p.setCandidates).toContain('dom');
  });
});

describe('real Card Slinger OCR output', () => {
  const KNOWN = new Set(['acr', 'tle', 'dom', 'woe', 'mom']);
  it('keeps the set code at the line start, not an artist look-alike ("tie" → TLE)', () => {
    // First line half cut off; "EN" read as "8".
    const p = parseCollectorText('w vswr                            -\nACR * 8 tie fonse', KNOWN);
    expect(p.setCandidates[0]).toBe('acr');
    // the "8" after the set code is not a collector number
    expect(p.numberCandidates).toEqual([]);
  });
  it('reads "BN" right after the set code as EN', () => {
    const p = parseCollectorText('/ 0297                       h\n     ACR BN Ke Souss', KNOWN);
    expect(p.setCandidates[0]).toBe('acr');
    expect(p.collectorNumber).toBe('297');
    expect(p.lang).toBe('EN');
  });
  it('reads "85" as EN and "*" as an (unknown) separator', () => {
    const p = parseCollectorText('a 0297                        N\nACR * 85 me Sons', KNOWN);
    expect(p.setCandidates[0]).toBe('acr');
    expect(p.collectorNumber).toBe('297');
    expect(p.lang).toBe('EN');
    expect(p.foil).toBeUndefined();
  });
  it('finds nothing on a carpet', () => {
    const p = parseCollectorText('ERAS', KNOWN);
    expect(p.setCandidates).toEqual([]);
  });
});
