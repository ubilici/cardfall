// Name check: after a card was found by set code + collector number, the title read by OCR is
// compared with the card's name. A clear mismatch means a misread number or set code (e.g. 168 → 188),
// so the review asks before the card is added. Pure functions, unit-tested.

import type { ScryCard } from './scryfall';

const letters = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

/**
 * Edit distance of `needle` against the best-matching substring of `hay` (free start and end in `hay`):
 * junk OCR reads before or after the name (mana symbols, frame edges) costs nothing.
 */
export function substringDistance(needle: string, hay: string): number {
  const n = needle.length,
    m = hay.length;
  let prev = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i;
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.min(...prev);
}

/** All names the card's title bar can show: the name, each face of a double-faced / split card. */
export function cardNames(card: Pick<ScryCard, 'name' | 'card_faces'> & { printed_name?: string; flavor_name?: string }): string[] {
  const names = [card.name, ...card.name.split(' // '), ...(card.card_faces ?? []).map((f) => f.name)];
  if (card.printed_name) names.push(card.printed_name);
  if (card.flavor_name) names.push(card.flavor_name);
  return [...new Set(names)];
}

/**
 * 0…1: how well the read title matches the best of `names`. Junk around the read name is free; a read
 * shorter than the name (OCR lost a word) is searched for inside the name. A read under 40 % of the
 * name's length can't contradict it and counts as a match.
 */
export function titleSimilarity(read: string, names: string[]): number {
  const r = letters(read);
  if (!r) return 0;
  let best = 0;
  for (const name of names) {
    const n = letters(name);
    if (!n) continue;
    let sim: number;
    if (r.length >= n.length) sim = 1 - substringDistance(n, r) / n.length;
    else if (r.length < 0.4 * n.length) sim = 1;
    else sim = 1 - substringDistance(r, n) / r.length;
    if (sim > best) best = sim;
  }
  return best;
}

/** Below this the title clearly names another card. */
export const NAME_MATCH = 0.6;

/** Only titles read confidently and long enough are compared; otherwise there is nothing to check. */
export function titleUsable(query: string, confidence: number): boolean {
  return confidence >= 50 && letters(query).length >= 4;
}
