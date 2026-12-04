import { describe, expect, it } from 'vitest';
import { largestBlob } from '../src/imageproc';
import { foilVerdict, gaussianBlur, matchSeparator, ncc, renderShape, type SeparatorKind } from '../src/separator';
import { frameDiff, mergeParses, separatorSpan } from '../src/recognize';
import type { OcrWord } from '../src/ocr';
import type { ParsedCollector } from '../src/parse';

function rng(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/**
 * A light glyph background with a dark ★ or • of `size` px, blurred and noisy like a camera crop.
 * The star is drawn a little differently from the matcher's template (fatter, slightly rotated).
 */
function glyph(kind: SeparatorKind, size: number, sigma: number, noise: number, seed: number) {
  const w = 48,
    h = 36;
  const r = rng(seed);
  const cov = gaussianBlur(
    renderShape(w, h, { kind, cx: 24 + r() - 0.5, cy: 18 + r() - 0.5, size, inner: kind === 'star' ? 0.4 : undefined, rot: kind === 'star' ? (r() - 0.5) * 0.12 : 0 }),
    w,
    h,
    sigma,
  );
  const data = new Uint8ClampedArray(w * h);
  for (let i = 0; i < data.length; i++) data[i] = 225 - 170 * cov[i] + (r() + r() + r() - 1.5) * 2 * noise;
  return { w, h, data };
}

function classify(kind: SeparatorKind, size: number, sigma: number, noise: number, seed: number) {
  const img = glyph(kind, size, sigma, noise, seed);
  const blob = largestBlob(img, 6, 4, 42, 32, 20)!;
  const m = matchSeparator(img, blob)!;
  return { verdict: foilVerdict(m), evidence: m.evidence };
}

describe('separator template matching', () => {
  it('ncc is 1 for identical shapes and ignores brightness/contrast', () => {
    const a = renderShape(20, 20, { kind: 'star', cx: 10, cy: 10, size: 12 });
    expect(ncc(a, a)).toBeCloseTo(1, 5);
    expect(ncc(a, Array.from(a, (v) => 200 - 90 * v))).toBeCloseTo(-1, 5);
  });

  it('tells a clear star from a clear bullet', () => {
    for (let seed = 1; seed <= 4; seed++) {
      for (const size of [11, 15]) {
        expect(classify('star', size, 0.6, 8, seed).verdict).toBe('foil');
        expect(classify('disc', size, 0.6, 8, seed).verdict).toBe('nonfoil');
      }
      expect(classify('star', 15, 1, 10, seed).verdict).toBe('foil');
      expect(classify('disc', 15, 1.5, 10, seed).verdict).toBe('nonfoil');
    }
  }, 30_000);

  it('never decides the wrong way: unclear glyphs are "unsure"', () => {
    for (const noise of [5, 10])
      for (const size of [8, 11, 15])
        for (const sigma of [0.5, 1, 1.5, 2.2, 3])
          for (let seed = 1; seed <= 2; seed++) {
            expect(classify('star', size, sigma, noise, seed * 31 + size).verdict, `star ${size}px σ${sigma}`).not.toBe('nonfoil');
            expect(classify('disc', size, sigma, noise, seed * 31 + size).verdict, `disc ${size}px σ${sigma}`).not.toBe('foil');
          }
  }, 60_000);

  it('heavy blur leaves it unsure', () => {
    expect(classify('star', 11, 3, 10, 7).verdict).toBe('unsure');
    expect(classify('disc', 11, 3, 10, 7).verdict).toBe('unsure');
  });
});

const word = (text: string, x0: number, x1: number, line = 1): OcrWord => ({ text, line, bbox: { x0, x1, y0: 100, y1: 120 } });

describe('separatorSpan', () => {
  it('spans the gap between set code and language', () => {
    expect(separatorSpan([word('0168', 0, 50, 0), word('DOM', 10, 70), word('EN', 100, 130)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 100, glued: false });
  });

  it('skips a separator read as a letter or symbol word', () => {
    expect(separatorSpan([word('DOM', 10, 70), word('o', 78, 90), word('EN', 100, 130)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 100 });
    expect(separatorSpan([word('DOM', 10, 70), word('*', 78, 90), word('EN', 100, 130)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 100 });
  });

  it('estimates the glyph inside words OCR glued together', () => {
    // "DOM*EN" as one 6-character word: the glyph is the 4th character.
    expect(separatorSpan([word('DOM*EN', 10, 130)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 90, glued: true });
    // "DOM*" + "EN"
    expect(separatorSpan([word('DOM*', 10, 90), word('EN', 100, 130)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 100, glued: true });
    // "DOM" + "*EN"
    expect(separatorSpan([word('DOM', 10, 70), word('*EN', 80, 140)], 'DOM', 'EN')).toMatchObject({ x0: 70, x1: 100, glued: true });
  });

  it('gives up without a language word on the line', () => {
    expect(separatorSpan([word('DOM', 10, 70), word('EN', 100, 130, 2)], 'DOM', 'EN')).toBeNull();
    expect(separatorSpan([word('XYZ', 10, 70)], 'DOM', 'EN')).toBeNull();
  });
});

describe('mergeParses foil', () => {
  const p = (o: Partial<ParsedCollector>): ParsedCollector => ({ setCandidates: ['dom'], numberCandidates: ['168'], setCode: 'DOM', lang: 'EN', ...o });

  it('a shape read beats an OCR-text guess', () => {
    expect(mergeParses([p({ foil: false }), p({ foil: true, foilByShape: true })]).foil).toBe(true);
  });

  it('passes that disagree make it unsure', () => {
    const m = mergeParses([p({ foil: false, foilByShape: true }), p({ foil: true, foilByShape: true })]);
    expect(m.foil).toBeUndefined();
    expect(m.foilUnsure).toBe(true);
  });

  it('one clear pass settles an unsure one', () => {
    const m = mergeParses([p({ foilUnsure: true }), p({ foil: false, foilByShape: true })]);
    expect(m.foil).toBe(false);
    expect(m.foilUnsure).toBe(false);
  });

  it('stays unsure when no pass could tell', () => {
    expect(mergeParses([p({ foilUnsure: true }), p({})]).foilUnsure).toBe(true);
  });
});

describe('frameDiff', () => {
  it('is 0 for the same frame and grows with change', () => {
    const a = new Uint8ClampedArray(4 * 100).fill(100);
    const b = a.map((v, i) => (i % 4 === 1 ? v + 20 : v));
    expect(frameDiff(a, a)).toBe(0);
    expect(frameDiff(a, b)).toBe(20);
  });
});
