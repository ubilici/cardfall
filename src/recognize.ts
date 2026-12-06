import { FrameGrabber } from './camera';
import {
  boundingBox,
  CARD_H_MM,
  CARD_W_MM,
  cardToImage,
  pixelsPerMm,
  rectCorners,
  type CardRect,
  type Homography,
  type Quad,
} from './geometry';
import {
  adaptiveBinarize,
  largestBlob,
  grayToCanvas,
  measureQuality,
  normalizeForOcr,
  pad,
  warpGray,
  type FrameRegion,
  type GrayImage,
  type Quality,
} from './imageproc';
import { ocrCollector, ocrTitle, type OcrResult, type OcrWord } from './ocr';
import { cardNames, NAME_MATCH, titleSimilarity, titleUsable } from './namecheck';
import { foilVerdict, matchSeparator } from './separator';
import { cleanTitle, parseCollectorText, PRINTED_LANGS, type ParsedCollector } from './parse';
import { cardBySetNumber, cardNamedFuzzy, knownSetCodes, printsOf, type Finish, type ScryCard } from './scryfall';
import { cornersPx, type Calibration } from './store';

/** Output scale for OCR crops: ~24 px/mm puts the collector text at ~30 px cap height. */
const OCR_PX_PER_MM = 24;

/** Everything derived from a calibration for the current video size. */
export class CardGeometry {
  readonly quad: Quad;
  readonly H: Homography;

  constructor(
    readonly cal: Calibration,
    readonly videoW: number,
    readonly videoH: number,
  ) {
    this.quad = cornersPx(cal, videoW, videoH);
    const H = cardToImage(this.quad);
    if (!H) throw new Error('Degenerate calibration');
    this.H = H;
  }

  /** Motion-detection zone: the card's bounding box. */
  zone() {
    return boundingBox(this.quad, 0, this.videoW, this.videoH);
  }

  roiQuad(r: CardRect): Quad {
    return rectCorners(this.H, r);
  }

  roiBox(r: CardRect) {
    return boundingBox(this.roiQuad(r), 3, this.videoW, this.videoH);
  }

  pxPerMm(r: CardRect) {
    return pixelsPerMm(this.H, r);
  }

  sizeAt(r: CardRect, pxPerMm: number) {
    return {
      w: Math.max(8, Math.round((r.u1 - r.u0) * CARD_W_MM * pxPerMm)),
      h: Math.max(8, Math.round((r.v1 - r.v0) * CARD_H_MM * pxPerMm)),
    };
  }

  /** Rectified crop at OCR scale. */
  warpForOcr(region: FrameRegion, r: CardRect): GrayImage {
    const { w, h } = this.sizeAt(r, OCR_PX_PER_MM);
    return warpGray(region, this.H, r, w, h);
  }

  /** Rectified crop at the camera's native density (for honest sharpness numbers). */
  warpNative(region: FrameRegion, r: CardRect): GrayImage {
    const { w, h } = this.sizeAt(r, Math.max(2, this.pxPerMm(r)));
    return warpGray(region, this.H, r, w, h);
  }

  quality(region: FrameRegion, r: CardRect): Quality {
    return measureQuality(this.warpNative(region, r), this.pxPerMm(r));
  }
}

export interface Capture {
  id: string;
  time: number;
  geom: CardGeometry;
  collector: FrameRegion;
  title: FrameRegion;
  /** Small JPEG of the card zone as the camera saw it. */
  thumb: string;
  /** Resolves once the collector crop has been averaged over a few more frames (see averageFrames). */
  ready?: Promise<void>;
  /** Frames averaged into the collector crop. */
  frames?: number;
}

export function captureFrame(video: HTMLVideoElement, grabber: FrameGrabber, geom: CardGeometry): Capture {
  const frame = grabber.grab(video);
  const cb = geom.roiBox(geom.cal.collectorRoi);
  const tb = geom.roiBox(geom.cal.titleRoi);
  const z = geom.zone();
  const t = document.createElement('canvas');
  const scale = 240 / Math.max(z.w, z.h);
  t.width = Math.round(z.w * scale);
  t.height = Math.round(z.h * scale);
  t.getContext('2d')!.drawImage(frame, z.x, z.y, z.w, z.h, 0, 0, t.width, t.height);
  return {
    id: crypto.randomUUID?.() ?? String(Date.now() + Math.random()),
    time: Date.now(),
    geom,
    collector: grabber.region(cb.x, cb.y, cb.w, cb.h),
    title: grabber.region(tb.x, tb.y, tb.w, tb.h),
    thumb: t.toDataURL('image/jpeg', 0.7),
  };
}

/** Frames averaged into the collector crop: sensor noise drops by ~√n, which matters for the tiny ★ / •. */
const AVERAGE_FRAMES = 4;

/** Waits for the next decoded video frame (or ~1 frame time where requestVideoFrameCallback is missing). */
function nextVideoFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const rvfc = 'requestVideoFrameCallback' in video;
    let done = false;
    const finish = () => {
      if (!done) (done = true), resolve();
    };
    if (rvfc) video.requestVideoFrameCallback(finish);
    // Paused or hidden video never delivers a frame: don't wait for it.
    setTimeout(finish, rvfc ? 120 : 40);
  });
}

/** Mean absolute difference between two RGBA buffers (green channel, every 7th pixel). */
export function frameDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0,
    n = 0;
  for (let i = 1; i < a.length; i += 28) {
    sum += Math.abs(a[i] - b[i]);
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Averages the next frames into `cap.collector` while the card lies still. A frame that differs
 * clearly from the first (card or hand moving) ends it, so a new drop never blends in.
 */
export async function averageFrames(cap: Capture, video: HTMLVideoElement, grabber: FrameGrabber, frames = AVERAGE_FRAMES): Promise<number> {
  const { offX, offY, w, h, data: first } = cap.collector;
  const sum = new Uint16Array(first.length);
  for (let i = 0; i < first.length; i++) sum[i] = first[i];
  let n = 1;
  for (let k = 1; k < frames; k++) {
    await nextVideoFrame(video);
    if (video.videoWidth < offX + w || video.videoHeight < offY + h) break;
    grabber.grab(video);
    const next = grabber.region(offX, offY, w, h).data;
    if (frameDiff(first, next) > 6) break;
    for (let i = 0; i < next.length; i++) sum[i] += next[i];
    n++;
  }
  if (n > 1) {
    const avg = new Uint8ClampedArray(first.length);
    for (let i = 0; i < avg.length; i++) avg[i] = Math.round(sum[i] / n);
    cap.collector = { ...cap.collector, data: avg };
  }
  cap.frames = n;
  return n;
}

export type RecognitionStatus = 'matched' | 'choose' | 'failed';

export interface Recognition {
  status: RecognitionStatus;
  method?: 'set-number' | 'name' | 'manual' | 'picked';
  card?: ScryCard;
  candidates?: ScryCard[];
  finish: Finish;
  /** Foil as read from the separator (undefined = not readable). */
  foilRead?: boolean;
  /** The separator was there but ★ vs • was unclear and the printing exists in both: ask the user. */
  foilUnsure?: boolean;
  /** Set/number match whose title reads as another card: confirm before adding. `alt` = the card the title names. */
  nameCheck?: { read: string; similarity: number; alt?: ScryCard };
  parsed: ParsedCollector;
  ocr: { collector: (OcrResult & { pass: string })[]; title?: OcrResult; titleQuery?: string };
  quality: Quality;
  crops: { collector: string; collectorOcr: string; title?: string };
  log: string[];
  ms: number;
  error?: string;
  /** No text at all: probably no card in the zone. Logged, but no review window. */
  empty?: boolean;
}

/** Picks the finish: the read foil flag where the printing allows it. */
export function finishFor(card: ScryCard, foil: boolean | undefined): Finish {
  const f = card.finishes ?? ['nonfoil'];
  if (foil) return f.includes('foil') ? 'foil' : f.includes('etched') ? 'etched' : (f[0] as Finish);
  return f.includes('nonfoil') ? 'nonfoil' : (f[0] as Finish);
}

/** Best parse out of several OCR passes: prefer one with both set and number. */
export function mergeParses(parses: ParsedCollector[]): ParsedCollector {
  const score = (p: ParsedCollector) => (p.setCandidates.length ? 2 : 0) + (p.numberCandidates.length ? 2 : 0) + (p.lang ? 1 : 0);
  const sorted = [...parses].sort((a, b) => score(b) - score(a));
  const best = { ...sorted[0] };
  for (const p of sorted.slice(1)) {
    if (!best.setCandidates.length && p.setCandidates.length) {
      best.setCandidates = p.setCandidates;
      best.setCode = p.setCode;
    }
    if (!best.numberCandidates.length && p.numberCandidates.length) {
      best.numberCandidates = p.numberCandidates;
      best.collectorNumber = p.collectorNumber;
    }
    best.rarity ??= p.rarity;
    best.lang ??= p.lang;
  }
  // Foil: shape reads beat OCR-text guesses; passes that disagree leave it to the user.
  const shape = parses.filter((p) => p.foilByShape && p.foil !== undefined);
  const reads = (shape.length ? shape : parses).map((p) => p.foil).filter((f) => f !== undefined);
  best.foilByShape = shape.length > 0;
  if (reads.includes(true) && reads.includes(false)) {
    best.foil = undefined;
    best.foilUnsure = true;
  } else {
    best.foil = reads[0];
    best.foilUnsure = best.foil === undefined && parses.some((p) => p.foilUnsure);
  }
  return best;
}

export interface SeparatorRead {
  /** Decided finish; undefined when unsure or not measurable. */
  foil?: boolean;
  /** A glyph was measured but it could be either (blur, tiny glyph): ask the user. */
  unsure?: boolean;
  note: string;
  /** Template evidence (> 0 star, < 0 bullet), see matchSeparator. */
  evidence?: number;
}

const alnum = /[A-Za-z0-9]/;

/**
 * x-range of the separator between the set code and the language code, from the OCR word boxes.
 * Handles OCR gluing the glyph to a word ("MOM*", "MOM*EN", "*EN"): positions inside a word are
 * estimated from its character count.
 */
export function separatorSpan(words: OcrWord[], setCode: string, lang: string): { x0: number; x1: number; y0: number; y1: number; glued: boolean } | null {
  const setUp = setCode.toUpperCase();
  const si = words.findIndex((w) => w.text.toUpperCase().startsWith(setUp));
  if (si < 0) return null;
  const sw = words[si];
  const cw = (sw.bbox.x1 - sw.bbox.x0) / Math.max(1, sw.text.length);
  const rest = sw.text.slice(setUp.length);
  const x0 = rest ? sw.bbox.x0 + setUp.length * cw : sw.bbox.x1;
  let x1: number;
  let y0 = sw.bbox.y0,
    y1 = sw.bbox.y1;
  const langAt = rest.toUpperCase().lastIndexOf(lang.toUpperCase());
  if (rest && langAt > 0 && langAt + lang.length === rest.length) {
    // "MOM*EN": everything in one word.
    x1 = sw.bbox.x0 + (setUp.length + langAt) * cw;
  } else {
    // The language word is the next word with letters/digits after the set code (OCR may garble it:
    // "EN" → "BN", "85"); symbol words in between are the separator itself.
    // A lone character ("o", "e", "*") is the separator misread, not the language.
    const lw = words.slice(si + 1).find((w) => w.line === sw.line && w.text.replace(/[^A-Za-z0-9]/g, '').length >= 2);
    if (!lw) return null;
    const lead = lw.text.search(alnum);
    x1 = lw.bbox.x0 + (lead > 0 ? (lead * (lw.bbox.x1 - lw.bbox.x0)) / lw.text.length : 0);
    y0 = Math.min(y0, lw.bbox.y0);
    y1 = Math.max(y1, lw.bbox.y1);
  }
  const glued = rest.length > 0 || words.slice(si + 1).some((w) => w.line === sw.line && /^[^A-Za-z0-9]+[A-Za-z0-9]/.test(w.text));
  if (x1 - x0 < 2) return null;
  return { x0, x1, y0, y1, glued };
}

/**
 * Classifies the glyph between set code and language (• non-foil, ★ foil): the largest dark blob
 * there is matched against rendered star and bullet templates. OCR often drops or garbles this glyph.
 */
export function separatorFromShape(img: GrayImage, ocr: OcrResult, p: ParsedCollector): SeparatorRead {
  if (!p.setCode || !p.lang) return { note: 'separator: no set/lang' };
  const span = separatorSpan(ocr.words, p.setCode, p.lang);
  if (!span) return { note: 'separator: not found between set code and language', unsure: true };
  const textH = span.y1 - span.y0;
  // Glued words: the estimated edges may cut letters; slivers touching the edge are ignored by largestBlob.
  const m = span.glued ? textH * 0.15 : -2;
  const blob = largestBlob(img, span.x0 - m, span.y0 - 2, span.x1 + m, span.y1 + 2, textH);
  if (!blob || blob.relSize < 0.2 || blob.relSize > 1.2) return { note: `separator: no glyph (${blob ? blob.relSize.toFixed(2) : '-'})`, unsure: true };
  const match = matchSeparator(img, blob);
  const desc = `separator${span.glued ? ' (glued)' : ''}: ${blob.w}×${blob.h}px, ${blob.relSize.toFixed(2)}×text, fill ${blob.fill.toFixed(2)}`;
  if (!match) return { note: `${desc} → unsure`, unsure: true };
  const verdict = foilVerdict(match);
  const ev = `★ ${match.star.toFixed(3)} • ${match.disc.toFixed(3)} evidence ${match.evidence.toFixed(2)}`;
  if (verdict === 'unsure') return { note: `${desc}, ${ev} → unsure`, unsure: true, evidence: match.evidence };
  return { foil: verdict === 'foil', note: `${desc}, ${ev} → ${verdict === 'foil' ? '★ foil' : '• non-foil'}`, evidence: match.evidence };
}

/** Collector crop prepared for OCR: contrast-normalised (dark text on light) and binarised, both padded. */
export interface CollectorImages {
  norm: { img: GrayImage; inverted: boolean };
  paddedNorm: GrayImage;
  binCanvas: HTMLCanvasElement;
  normCanvas: HTMLCanvasElement;
}

export function prepareCollector(raw: GrayImage): CollectorImages {
  const norm = normalizeForOcr(raw);
  const bin = adaptiveBinarize(norm.img, Math.round(3 * OCR_PX_PER_MM), 0.15);
  const paddedNorm = pad(norm.img, 16);
  return { norm, paddedNorm, binCanvas: grayToCanvas(pad(bin, 16)), normCanvas: grayToCanvas(paddedNorm) };
}

/** One OCR pass over the collector line + parse + separator shape. Shared by the scanner and the replay tool. */
export async function readCollectorPass(
  pass: 'binary' | 'gray',
  canvas: HTMLCanvasElement,
  imgs: CollectorImages,
  knownSets: Set<string>,
  detectFoil = true,
): Promise<{ ocr: OcrResult & { pass: string }; parsed: ParsedCollector; separator: string; evidence?: number; notes: string[] }> {
  const r = await ocrCollector(canvas);
  const p = parseCollectorText(r.text, knownSets);
  // Shape check on the normalised image (padded exactly like the OCR input, so word boxes line up).
  const sep = separatorFromShape(imgs.paddedNorm, r, p);
  if (sep.foil !== undefined) {
    p.foil = sep.foil;
    p.foilByShape = true;
  }
  // Unclear glyph: a weak OCR guess ("." / "e" for •) must not decide it; an explicit ★ may.
  else if (sep.unsure && !p.foil) {
    p.foil = undefined;
    p.foilUnsure = true;
  }
  if (!detectFoil) {
    p.foil = false;
    p.foilUnsure = false;
  }
  return {
    ocr: { ...r, pass },
    parsed: p,
    separator: sep.note,
    evidence: sep.evidence,
    notes: [
      `OCR[${pass}] ${r.ms} ms, conf ${Math.round(r.confidence)}: ${JSON.stringify(r.text)}`,
      `  ${sep.note}`,
      `  → set ${p.setCode ?? '?'} [${p.setCandidates.join(',')}] # ${p.collectorNumber ?? '?'} lang ${p.lang ?? '?'} foil ${p.foil ?? (p.foilUnsure ? 'unsure' : '?')}`,
    ],
  };
}

async function lookupBySetNumber(p: ParsedCollector, log: string[]): Promise<ScryCard | null> {
  let tries = 0;
  // Rarity "T": a token, numbered in the set's token set (FRC → TFRC).
  const sets = p.rarity === 'T' ? [...new Set(p.setCandidates.slice(0, 2).flatMap((s) => (s.startsWith('t') ? [s] : [`t${s}`, s])))] : p.setCandidates;
  for (const set of sets.slice(0, 3)) {
    for (const num of p.numberCandidates.slice(0, 2)) {
      if (tries++ >= 5) return null;
      const card = await cardBySetNumber(set, num);
      log.push(`Scryfall /cards/${set}/${num} → ${card ? card.name : 'not found'}`);
      if (card) return card;
    }
  }
  return null;
}

export async function recognize(cap: Capture, opts: { detectFoil?: boolean } = {}): Promise<Recognition> {
  const detectFoil = opts.detectFoil ?? true;
  const t0 = performance.now();
  const { geom } = cap;
  const cal = geom.cal;
  const log: string[] = [];
  await cap.ready?.catch(() => {});
  const knownSets = await knownSetCodes();

  // --- 1. Collector info ------------------------------------------------------------
  const quality = geom.quality(cap.collector, cal.collectorRoi);
  const raw = geom.warpForOcr(cap.collector, cal.collectorRoi);
  const imgs = prepareCollector(raw);
  const { norm, binCanvas, normCanvas } = imgs;
  const rec: Recognition = {
    status: 'failed',
    finish: 'nonfoil',
    parsed: { setCandidates: [], numberCandidates: [] },
    ocr: { collector: [] },
    quality,
    crops: { collector: grayToCanvas(raw).toDataURL('image/png'), collectorOcr: binCanvas.toDataURL('image/png') },
    log,
    ms: 0,
  };
  log.push(`Collector crop ${raw.w}×${raw.h}, ${norm.inverted ? 'light-on-dark (inverted)' : 'dark-on-light'}, ${quality.pxPerMm.toFixed(1)} px/mm, ${cap.frames ?? 1} frame(s) averaged`);

  const parses: ParsedCollector[] = [];
  const passes = [
    ['binary', binCanvas],
    ['gray', normCanvas],
  ] as const;
  const runPass = async (i: number) => {
    const [pass, canvas] = passes[i];
    const { ocr: r, parsed: p, notes } = await readCollectorPass(pass, canvas, imgs, knownSets, detectFoil);
    rec.ocr.collector.push(r);
    log.push(...notes);
    parses.push(p);
    rec.parsed = mergeParses(parses);
    return p;
  };

  // Title OCR, at most once per capture: name check after a set/number match, or the fallback search.
  // Started while Scryfall is being asked, so it mostly runs in the shadow of the network request.
  let titleRead: Promise<{ tr: OcrResult; query: string }> | null = null;
  const readTitle = () =>
    (titleRead ??= (async () => {
      const titleRaw = geom.warpForOcr(cap.title, cal.titleRoi);
      const titleNorm = normalizeForOcr(titleRaw);
      const titleCanvas = grayToCanvas(pad(titleNorm.img, 16));
      rec.crops.title = titleCanvas.toDataURL('image/png');
      const tr = await ocrTitle(titleCanvas);
      rec.ocr.title = tr;
      const query = cleanTitle(tr.text);
      rec.ocr.titleQuery = query;
      log.push(`Title OCR ${tr.ms} ms, conf ${Math.round(tr.confidence)}: ${JSON.stringify(tr.text)} → "${query}"`);
      return { tr, query };
    })());

  /**
   * Set/number match: does the title agree? A token whose title names it (same set + number in the set's
   * token set, e.g. "T 0006 FRC" = TFRC #6) replaces the match; any other clear mismatch (misread number
   * or set) is asked about.
   */
  const checkName = async (card: ScryCard): Promise<ScryCard | null> => {
    try {
      const { tr, query } = await readTitle();
      if (rec.parsed.lang && PRINTED_LANGS[rec.parsed.lang] && PRINTED_LANGS[rec.parsed.lang] !== 'en') {
        log.push(`Name check skipped: printed in ${rec.parsed.lang}.`);
        return null;
      }
      if (!titleUsable(query, tr.confidence)) {
        log.push('Name check skipped: title not read clearly.');
        return null;
      }
      const sim = titleSimilarity(query, cardNames(card));
      log.push(`Name check: "${query}" vs "${card.name}" → ${Math.round(sim * 100)}%`);
      if (sim >= NAME_MATCH) return null;
      if (!card.set.startsWith('t')) {
        const token = await cardBySetNumber(`t${card.set}`, card.collector_number).catch(() => null);
        const tokenSim = token ? titleSimilarity(query, cardNames(token)) : 0;
        log.push(`Scryfall /cards/t${card.set}/${card.collector_number} → ${token ? `${token.name} (${Math.round(tokenSim * 100)}%)` : 'not found'}`);
        if (token && tokenSim >= NAME_MATCH) {
          log.push('  → token');
          return token;
        }
      }
      // The title probably names the right card: look for it in the same set.
      const alt = await cardNamedFuzzy(query, card.set).catch(() => null);
      const altOk = alt && alt.id !== card.id && titleSimilarity(query, cardNames(alt)) >= NAME_MATCH;
      log.push(`  mismatch → asking${altOk ? `; title search in ${card.set.toUpperCase()} → ${alt.name} #${alt.collector_number}` : ''}`);
      rec.nameCheck = { read: query, similarity: sim, alt: altOk ? alt : undefined };
    } catch (e) {
      log.push(`Name check failed: ${e instanceof Error ? e.message : e}`);
    }
    return null;
  };

  const finish = async (card: ScryCard, method: Recognition['method']) => {
    if (method === 'set-number') card = (await checkName(card)) ?? card;
    const both = (card.finishes ?? []).includes('nonfoil') && (card.finishes ?? []).some((f) => f !== 'nonfoil');
    // Matched after one pass but the star/bullet was unclear: the other pass may settle it.
    if (both && rec.parsed.foilUnsure && parses.length < passes.length) {
      log.push('Foil unclear: reading the separator once more.');
      try {
        const prev = rec.parsed;
        await runPass(parses.length);
        // Keep set/number of the match; only the foil read may change.
        rec.parsed = { ...prev, foil: rec.parsed.foil, foilUnsure: rec.parsed.foilUnsure, foilByShape: rec.parsed.foilByShape };
      } catch {
        /* keep the first read */
      }
    }
    rec.card = card;
    rec.method = method;
    rec.status = 'matched';
    rec.finish = finishFor(card, rec.parsed.foil);
    rec.foilRead = rec.parsed.foil;
    // Kept even for single-finish printings: the review may still switch to another printing.
    rec.foilUnsure = detectFoil && rec.parsed.foil === undefined && !!rec.parsed.foilUnsure;
    if (rec.foilUnsure && both) log.push('Foil: unsure → asking.');
    rec.ms = Math.round(performance.now() - t0);
    return rec;
  };

  try {
    for (let i = 0; i < passes.length; i++) {
      const p = await runPass(i);
      if (p.setCandidates.length && p.numberCandidates.length) {
        void readTitle().catch(() => {});
        const card = await lookupBySetNumber(p, log);
        if (card) return await finish(card, 'set-number');
      }
    }
    // Combination of both passes (e.g. set from one, number from the other).
    if (rec.parsed.setCandidates.length && rec.parsed.numberCandidates.length && parses.every((p) => !(p.setCandidates.length && p.numberCandidates.length))) {
      const card = await lookupBySetNumber(rec.parsed, log);
      if (card) return await finish(card, 'set-number');
    }
    if (rec.parsed.lang && PRINTED_LANGS[rec.parsed.lang] !== 'en') log.push(`Printed language ${rec.parsed.lang}: using the English printing for prices.`);

    // --- 2. Title fallback ------------------------------------------------------------
    const { tr, query } = await readTitle();
    // Nothing readable anywhere: most likely no card in the zone (stack removed, a hand, …).
    // Real cards give a confident title (~90) even when the collector line fails.
    const markIfEmpty = () => {
      // A stray digit read from a textured surface does not make it a card.
      const noParse = !rec.parsed.setCandidates.length && (!rec.parsed.numberCandidates.length || Math.max(0, ...rec.ocr.collector.map((o) => o.confidence)) < 40);
      const collectorConf = Math.max(0, ...rec.ocr.collector.map((o) => o.confidence));
      const collectorText = rec.ocr.collector.some((o) => /[A-Za-z0-9]{3,}/.test(o.text));
      const titleWeak = tr.confidence < 45 || query.replace(/[^A-Za-z]/g, '').length < 3;
      if (noParse && titleWeak && (!collectorText || collectorConf < 40)) {
        rec.empty = true;
        log.push(`No card text found (collector conf ${Math.round(collectorConf)}, title conf ${Math.round(tr.confidence)}) — probably an empty zone.`);
      }
    };
    if (query.replace(/[^A-Za-z]/g, '').length < 3) {
      log.push('Title too short to search.');
      markIfEmpty();
      rec.ms = Math.round(performance.now() - t0);
      return rec;
    }
    const knownSet = rec.parsed.setCandidates.find((s) => knownSets.has(s));
    let named = knownSet ? await cardNamedFuzzy(query, knownSet) : null;
    if (knownSet) log.push(`Scryfall fuzzy "${query}" in ${knownSet} → ${named?.name ?? 'not found'}`);
    if (named) return await finish(named, 'name');
    named = await cardNamedFuzzy(query);
    log.push(`Scryfall fuzzy "${query}" → ${named?.name ?? 'not found'}`);
    if (!named) {
      markIfEmpty();
      rec.ms = Math.round(performance.now() - t0);
      return rec;
    }

    // --- 3. Which printing? -----------------------------------------------------------
    const prints = await printsOf(named.name);
    log.push(`${prints.length} printings of ${named.name}`);
    let narrowed = prints;
    const num = rec.parsed.collectorNumber;
    if (num) {
      const byNum = prints.filter((c) => c.collector_number === num);
      if (byNum.length) narrowed = byNum;
      log.push(`  filtered by #${num}: ${byNum.length}`);
    }
    if (narrowed.length <= 1) return await finish(narrowed[0] ?? named, 'name');
    rec.status = 'choose';
    rec.card = named;
    rec.candidates = narrowed.slice(0, 60);
    rec.method = 'name';
    rec.finish = finishFor(named, rec.parsed.foil);
    rec.foilRead = rec.parsed.foil;
    rec.foilUnsure = detectFoil && rec.parsed.foil === undefined && !!rec.parsed.foilUnsure;
  } catch (e) {
    rec.error = e instanceof Error ? e.message : String(e);
    log.push(`Error: ${rec.error}`);
  }
  rec.ms = Math.round(performance.now() - t0);
  return rec;
}
