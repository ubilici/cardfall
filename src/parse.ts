// Parser for the bottom-left collector info of Magic cards (M15 frame and newer), e.g.
//   "123/280 R"            "0123 R"           "R 0123"
//   "DOM • EN  ✎ Artist"   "MOM ★ EN ✎ Artist"
// OCR output is noisy, so everything here is tolerant and produces ranked candidates.

/** Printed language code → Scryfall language code. */
export const PRINTED_LANGS: Record<string, string> = {
  EN: 'en',
  DE: 'de',
  FR: 'fr',
  IT: 'it',
  ES: 'es',
  SP: 'es',
  PT: 'pt',
  JP: 'ja',
  JA: 'ja',
  KO: 'ko',
  KR: 'ko',
  RU: 'ru',
  CS: 'zhs',
  CT: 'zht',
  PH: 'ph',
};

const RARITIES = new Set(['C', 'U', 'R', 'M', 'S', 'L', 'T', 'P']);
// Only an explicit star counts: Tesseract often reads a plain bullet as '*', so '*' stays 'unknown'.
const FOIL_SEPARATORS = /[★☆✱✶✷✸]/;
const NONFOIL_SEPARATORS = /[•·∙●◦.,\-–_°oOeE]/;

export interface ParsedCollector {
  /** Set code exactly as read (uppercase), if any. */
  setCode?: string;
  /** Scryfall set codes to try (lowercase), best first. */
  setCandidates: string[];
  /** Printed collector number with leading zeros stripped, e.g. "123". */
  collectorNumber?: string;
  /** Scryfall collector numbers to try, best first. */
  numberCandidates: string[];
  printedTotal?: number;
  rarity?: string;
  /** Printed language code, e.g. "EN". */
  lang?: string;
  /** undefined = separator not readable. */
  foil?: boolean;
  /** Set by the separator shape check: a glyph is there but ★ vs • is unclear. */
  foilUnsure?: boolean;
  /** The foil flag comes from the separator shape check (not from the OCR text). */
  foilByShape?: boolean;
  separator?: string;
}

interface Token {
  text: string;
  alnum: boolean;
  line: number;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, li) => {
      for (const m of line.matchAll(/[A-Za-z0-9]+|[^\sA-Za-z0-9]+/g)) {
        tokens.push({ text: m[0], alnum: /^[A-Za-z0-9]+$/.test(m[0]), line: li });
      }
    });
  return tokens;
}

/** Character confusions typical for Tesseract on small uppercase print. */
const CONFUSIONS: Record<string, string[]> = {
  O: ['0', 'D', 'Q'],
  '0': ['O', 'D'],
  D: ['O', '0'],
  Q: ['O'],
  I: ['1', 'L', 'T'],
  '1': ['I', 'L'],
  L: ['1', 'I'],
  Z: ['2'],
  '2': ['Z'],
  S: ['5'],
  '5': ['S'],
  G: ['6', 'C'],
  '6': ['G'],
  B: ['8'],
  '8': ['B'],
  A: ['4'],
  '4': ['A'],
  T: ['7', 'I'],
  '7': ['T'],
  C: ['G', 'O'],
  U: ['V'],
  V: ['U'],
  M: ['N'],
  N: ['M', 'H'],
  H: ['N'],
  E: ['F'],
  F: ['E'],
  P: ['R'],
  R: ['P'],
  K: ['X'],
  X: ['K'],
  W: ['V'],
};

/** Variants of a set code with up to `maxSubs` character substitutions, ordered by substitution count. */
export function setCodeVariants(code: string, maxSubs = 2): string[] {
  const seen = new Set<string>([code]);
  let frontier = [code];
  const ordered = [code];
  for (let s = 0; s < maxSubs; s++) {
    const next: string[] = [];
    for (const c of frontier) {
      for (let i = 0; i < c.length; i++) {
        for (const alt of CONFUSIONS[c[i]] ?? []) {
          const v = c.slice(0, i) + alt + c.slice(i + 1);
          if (!seen.has(v)) {
            seen.add(v);
            next.push(v);
            ordered.push(v);
          }
        }
      }
    }
    frontier = next;
  }
  return ordered;
}

/** Fix letters that OCR commonly puts into digit strings. */
export function digitsFromOcr(s: string): string {
  return s.replace(/[OoDQ]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
}

function stripZeros(n: string): string {
  const s = n.replace(/^0+(?=\d)/, '');
  return s;
}

function isDigitish(s: string): boolean {
  if (!/^[0-9OoDIlSBZG]+$/.test(s)) return false;
  const digits = (s.match(/[0-9]/g) ?? []).length;
  return digits >= 1 && digits / s.length >= 0.5;
}

/**
 * OCR often garbles the tiny language code ("EN" → "BN", "8N", "85", "EM"). Directly after a set code we
 * accept such look-alikes as English.
 */
function fuzzyLang(text: string): string | undefined {
  const up = text.toUpperCase();
  if (up in PRINTED_LANGS && up.length === 2) return up;
  if (/^[E8B3F][NMH5]$/.test(up)) return 'EN';
  return undefined;
}

const isSetLike = (t: Token) => t.alnum && t.text.length >= 3 && t.text.length <= 5 && /[A-Za-z]/.test(t.text);

/**
 * Set code when no language code was read: scores 3–5 character tokens. The set code starts its line
 * in the modern frame and is followed by the separator (• / ★, often read as * or +) or the language.
 * Exact known sets beat OCR-corrected look-alikes; tokens further right (artist name) lose.
 */
function findSetIndex(tokens: Token[], used: Set<number>, knownSets?: Set<string>): number {
  let best = -1,
    bestScore = 0;
  tokens.forEach((t, i) => {
    if (used.has(i) || !isSetLike(t)) return;
    const up = t.text.toUpperCase();
    let score = 0;
    if (knownSets?.size) {
      if (knownSets.has(up.toLowerCase())) score += 3;
      else if (setCodeVariants(up, 1).some((v) => knownSets.has(v.toLowerCase()))) score += 1;
      else return;
    }
    const lineTokens = tokens.map((x, j) => ({ x, j })).filter(({ x }) => x.line === t.line);
    const pos = lineTokens.filter(({ x }) => x.alnum).findIndex(({ j }) => j === i);
    if (pos === 0) score += 3;
    else score -= Math.min(3, pos);
    const next = tokens[i + 1];
    if (next && next.line === t.line && (!next.alnum || fuzzyLang(next.text) || /^[eEoO]$/.test(next.text))) score += 2;
    if (t.line === tokens[tokens.length - 1].line) score += 1;
    // Without a set list only a clearly positioned token counts.
    if (!knownSets?.size && score < 5) return;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return bestScore >= 3 ? best : -1;
}

function findLangIndex(tokens: Token[]): number {
  // Prefer the last language-looking token that has a plausible set code before it.
  for (let k = tokens.length - 1; k >= 1; k--) {
    const t = tokens[k];
    if (!t.alnum || !(t.text.toUpperCase() in PRINTED_LANGS) || t.text.length !== 2) continue;
    // lang code must be uppercase in print; accept OCR mixed case only if the set token exists
    for (let j = k - 1; j >= Math.max(0, k - 3); j--) {
      const s = tokens[j];
      if (s.line !== t.line) break;
      if (s.alnum && s.text.length >= 3 && s.text.length <= 5 && /[A-Za-z]/.test(s.text)) return k;
    }
  }
  return -1;
}

export function parseCollectorText(text: string, knownSets?: Set<string>): ParsedCollector {
  const tokens = tokenize(text);
  const result: ParsedCollector = { setCandidates: [], numberCandidates: [] };
  const used = new Set<number>();

  // --- Set code + language + foil separator -------------------------------------------
  let setIdx = -1;
  const langIdx = findLangIndex(tokens);
  if (langIdx >= 0) {
    result.lang = tokens[langIdx].text.toUpperCase();
    used.add(langIdx);
    const between: string[] = [];
    for (let j = langIdx - 1; j >= Math.max(0, langIdx - 3); j--) {
      const s = tokens[j];
      if (s.alnum && s.text.length >= 3 && s.text.length <= 5 && /[A-Za-z]/.test(s.text)) {
        setIdx = j;
        break;
      }
      between.unshift(s.text);
    }
    const sep = between.join('');
    if (sep) {
      result.separator = sep;
      if (FOIL_SEPARATORS.test(sep)) result.foil = true;
      else if (NONFOIL_SEPARATORS.test(sep)) result.foil = false;
    }
  } else {
    // Glued form, e.g. "DOMeEN", "DOMEN", "DOMENKevWalker" (OCR lost the spaces/bullet).
    for (let k = tokens.length - 1; k >= 0; k--) {
      if (!tokens[k].alnum) continue;
      const re = /^([A-Z0-9]{3,5}?)([EOeo])?(EN|DE|FR|IT|ES|PT|JP|KO|RU|CS|CT|PH)(?=$|[A-Z][a-z]|[^A-Za-z])/g;
      let m = re.exec(tokens[k].text);
      // With a set list, prefer the split whose set code is known.
      if (m && knownSets?.size) {
        const all: RegExpExecArray[] = [];
        for (let len = 3; len <= 5; len++) {
          const mm = new RegExp(`^([A-Z0-9]{${len}})([EOeo])?(EN|DE|FR|IT|ES|PT|JP|KO|RU|CS|CT|PH)(?=$|[A-Z][a-z]|[^A-Za-z])`).exec(tokens[k].text);
          if (mm) all.push(mm);
        }
        m = all.find((x) => setCodeVariants(x[1], 1).some((v) => knownSets.has(v.toLowerCase()))) ?? m;
      }
      if (m && /[A-Z]/.test(m[1])) {
        result.lang = m[3];
        result.setCode = m[1];
        if (m[2]) {
          result.separator = m[2];
          result.foil = false;
        }
        setIdx = k;
        break;
      }
    }
  }
  if (setIdx < 0 && !result.setCode) {
    setIdx = findSetIndex(tokens, used, knownSets);
    if (setIdx >= 0) {
      // Language + separator right after the set code, tolerating OCR look-alikes.
      const between: string[] = [];
      for (let k = setIdx + 1; k < tokens.length && tokens[k].line === tokens[setIdx].line && k <= setIdx + 3; k++) {
        const t = tokens[k];
        const lang = t.alnum ? fuzzyLang(t.text) : undefined;
        if (lang) {
          result.lang = lang;
          used.add(k);
          break;
        }
        if (t.alnum && !/^[eEoO]$/.test(t.text)) break;
        between.push(t.text);
      }
      const sep = between.join('');
      if (sep && result.lang) {
        result.separator = sep;
        if (FOIL_SEPARATORS.test(sep)) result.foil = true;
        else if (NONFOIL_SEPARATORS.test(sep)) result.foil = false;
      }
    }
  }
  if (setIdx >= 0) {
    used.add(setIdx);
    result.setCode ??= tokens[setIdx].text.toUpperCase();
  }

  // --- Collector number ---------------------------------------------------------------
  const joined = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const slash = joined.map((l) => /([0-9OoDIlSBZ]{1,4})\s*\/\s*([0-9OoDIlSBZ]{1,4})/.exec(l)).find((m) => m && isDigitish(m[1]));
  let numberTokenIdx = -1;
  let suffix = '';
  if (slash) {
    result.collectorNumber = stripZeros(digitsFromOcr(slash[1]));
    const total = parseInt(digitsFromOcr(slash[2]), 10);
    if (!Number.isNaN(total)) result.printedTotal = total;
    numberTokenIdx = tokens.findIndex((t) => t.text === slash[1]);
  } else {
    let best = -1;
    let bestScore = -Infinity;
    tokens.forEach((t, i) => {
      if (!t.alnum || used.has(i)) return;
      const m = /^([0-9OoDIlSBZG]{1,5})([a-zA-Z]?)$/.exec(t.text);
      if (!m || !isDigitish(m[1])) return;
      let score = 0;
      if (/^0\d{3}$/.test(digitsFromOcr(m[1]))) score += 3; // newer sets: "0123"
      if (/^\d+$/.test(m[1])) score += 2; // read cleanly as digits
      const neighbours = [tokens[i - 1], tokens[i + 1]].filter((n) => n && n.line === t.line);
      if (neighbours.some((n) => n.alnum && n.text.length === 1 && RARITIES.has(n.text.toUpperCase()))) score += 2;
      if (setIdx >= 0 && t.line < tokens[setIdx].line) score += 1; // number line is above set line
      if (setIdx >= 0 && t.line === tokens[setIdx].line && i > setIdx) return; // artist area / garbled language code
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best >= 0) {
      numberTokenIdx = best;
      const m = /^([0-9OoDIlSBZG]{1,5})([a-zA-Z]?)$/.exec(tokens[best].text)!;
      result.collectorNumber = stripZeros(digitsFromOcr(m[1]));
      if (m[2]) {
        if (RARITIES.has(m[2]) && m[2] === m[2].toUpperCase()) result.rarity = m[2];
        else suffix = m[2].toLowerCase();
      }
    }
  }
  if (numberTokenIdx >= 0) {
    used.add(numberTokenIdx);
    // star right after the number = promo/foil-only marker
    const after = tokens[numberTokenIdx + 1];
    if (after && !after.alnum && after.line === tokens[numberTokenIdx].line && FOIL_SEPARATORS.test(after.text) && !slash) {
      suffix = suffix || '★';
    }
  }

  // --- Rarity -------------------------------------------------------------------------
  if (!result.rarity && numberTokenIdx >= 0) {
    const line = tokens[numberTokenIdx].line;
    const near = [numberTokenIdx + 1, numberTokenIdx - 1, numberTokenIdx + 2, numberTokenIdx + 3];
    for (const i of near) {
      const t = tokens[i];
      if (t && t.line === line && t.alnum && t.text.length === 1 && RARITIES.has(t.text.toUpperCase())) {
        result.rarity = t.text.toUpperCase();
        break;
      }
    }
  }

  // --- Candidates ---------------------------------------------------------------------
  if (result.setCode) {
    const variants = setCodeVariants(result.setCode.toUpperCase()).map((v) => v.toLowerCase());
    const known = knownSets?.size ? variants.filter((v) => knownSets.has(v)) : [];
    result.setCandidates = known.length ? known : [result.setCode.toLowerCase()];
  }
  if (result.collectorNumber) {
    const base = result.collectorNumber;
    const c = suffix ? [base + suffix, base] : [base];
    result.numberCandidates = [...new Set(c)];
  }
  return result;
}

/** Cleans OCR output of the title line into a query for Scryfall's fuzzy name search. */
export function cleanTitle(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /[A-Za-z]{2,}/.test(l))
      .sort((a, b) => b.replace(/[^A-Za-z]/g, '').length - a.replace(/[^A-Za-z]/g, '').length)[0] ?? '';
  return line
    .replace(/[^A-Za-z0-9',\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^A-Za-z]+/, '')
    .replace(/(\s+[A-Za-z0-9]{1,2})+$/, (m) => (/[a-z]{2}/.test(m) ? m : '')) // drop trailing mana-symbol junk
    .trim();
}
