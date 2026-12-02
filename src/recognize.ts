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
import { ocrCollector, ocrTitle, type OcrResult } from './ocr';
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

export type RecognitionStatus = 'matched' | 'choose' | 'failed';

export interface Recognition {
  status: RecognitionStatus;
  method?: 'set-number' | 'name' | 'manual' | 'picked';
  card?: ScryCard;
  candidates?: ScryCard[];
  finish: Finish;
  /** Foil as read from the separator (undefined = not readable). */
  foilRead?: boolean;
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
    best.foil ??= p.foil;
    best.rarity ??= p.rarity;
    best.lang ??= p.lang;
  }
  return best;
}

/**
 * Classifies the glyph between set code and language (• non-foil, ★ foil) by its shape:
 * a bullet is a compact filled disc, a star has a low fill ratio. OCR often drops this glyph.
 */
export function separatorFromShape(img: GrayImage, ocr: OcrResult, p: ParsedCollector): { foil?: boolean; note: string; starScore?: number } {
  if (!p.setCode || !p.lang) return { note: 'separator: no set/lang' };
  const words = ocr.words;
  const setUp = p.setCode.toUpperCase();
  const si = words.findIndex((w) => w.text.toUpperCase().startsWith(setUp));
  if (si < 0) return { note: 'separator: set word not found' };
  const sw = words[si];
  // The language word is the next word with letters/digits after the set code (OCR may garble it:
  // "EN" → "BN", "85"); pure symbol words in between are the separator itself.
  const lw = words.slice(si + 1).find((w) => w.line === sw.line && /[A-Za-z0-9]/.test(w.text));
  if (!lw) return { note: 'separator: glued to set code, not measurable' };
  const textH = sw.bbox.y1 - sw.bbox.y0;
  const blob = largestBlob(img, sw.bbox.x1 + 2, Math.min(sw.bbox.y0, lw.bbox.y0) - 2, lw.bbox.x0 - 2, Math.max(sw.bbox.y1, lw.bbox.y1) + 2, textH);
  if (!blob || blob.relSize < 0.2 || blob.relSize > 1.2) return { note: `separator: no glyph (${blob ? blob.relSize.toFixed(2) : '-'})` };
  const desc = `separator: fill ${blob.fill.toFixed(2)}, top ${blob.topRatio.toFixed(2)}, ${blob.w}×${blob.h}px, ${blob.relSize.toFixed(2)}×text`;
  // Star: spiky top and/or low fill. Disc: wide top and high fill.
  // Calling a non-foil "foil" inflates the value, so only a clear star counts; everything else is non-foil.
  const starScore = (0.7 - blob.fill) * 2 + (0.5 - blob.topRatio);
  const score = `star score ${starScore.toFixed(2)}`;
  if (starScore > 0.3 && blob.relSize >= 0.3) return { foil: true, note: `${desc}, ${score} → ★ foil`, starScore };
  return { foil: false, note: `${desc}, ${score} → • non-foil`, starScore };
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
): Promise<{ ocr: OcrResult & { pass: string }; parsed: ParsedCollector; separator: string; starScore?: number; notes: string[] }> {
  const r = await ocrCollector(canvas);
  const p = parseCollectorText(r.text, knownSets);
  // Shape check on the normalised image (padded exactly like the OCR input, so word boxes line up).
  const sep = separatorFromShape(imgs.paddedNorm, r, p);
  if (sep.foil !== undefined) p.foil = sep.foil;
  if (!detectFoil) p.foil = false;
  return {
    ocr: { ...r, pass },
    parsed: p,
    separator: sep.note,
    starScore: sep.starScore,
    notes: [
      `OCR[${pass}] ${r.ms} ms, conf ${Math.round(r.confidence)}: ${JSON.stringify(r.text)}`,
      `  ${sep.note}`,
      `  → set ${p.setCode ?? '?'} [${p.setCandidates.join(',')}] # ${p.collectorNumber ?? '?'} lang ${p.lang ?? '?'} foil ${p.foil ?? '?'}`,
    ],
  };
}

async function lookupBySetNumber(p: ParsedCollector, log: string[]): Promise<ScryCard | null> {
  let tries = 0;
  for (const set of p.setCandidates.slice(0, 3)) {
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
  log.push(`Collector crop ${raw.w}×${raw.h}, ${norm.inverted ? 'light-on-dark (inverted)' : 'dark-on-light'}, ${quality.pxPerMm.toFixed(1)} px/mm`);

  const finish = (card: ScryCard, method: Recognition['method']) => {
    rec.card = card;
    rec.method = method;
    rec.status = 'matched';
    rec.finish = finishFor(card, rec.parsed.foil);
    rec.foilRead = rec.parsed.foil;
    rec.ms = Math.round(performance.now() - t0);
    return rec;
  };

  try {
    const parses: ParsedCollector[] = [];
    for (const [pass, canvas] of [
      ['binary', binCanvas],
      ['gray', normCanvas],
    ] as const) {
      const { ocr: r, parsed: p, notes } = await readCollectorPass(pass, canvas, imgs, knownSets, detectFoil);
      rec.ocr.collector.push(r);
      log.push(...notes);
      parses.push(p);
      rec.parsed = mergeParses(parses);
      if (p.setCandidates.length && p.numberCandidates.length) {
        const card = await lookupBySetNumber(p, log);
        if (card) return finish(card, 'set-number');
      }
    }
    // Combination of both passes (e.g. set from one, number from the other).
    if (rec.parsed.setCandidates.length && rec.parsed.numberCandidates.length && parses.every((p) => !(p.setCandidates.length && p.numberCandidates.length))) {
      const card = await lookupBySetNumber(rec.parsed, log);
      if (card) return finish(card, 'set-number');
    }
    if (rec.parsed.lang && PRINTED_LANGS[rec.parsed.lang] !== 'en') log.push(`Printed language ${rec.parsed.lang}: using the English printing for prices.`);

    // --- 2. Title fallback ------------------------------------------------------------
    const titleRaw = geom.warpForOcr(cap.title, cal.titleRoi);
    const titleNorm = normalizeForOcr(titleRaw);
    const titleCanvas = grayToCanvas(pad(titleNorm.img, 16));
    rec.crops.title = titleCanvas.toDataURL('image/png');
    const tr = await ocrTitle(titleCanvas);
    rec.ocr.title = tr;
    const query = cleanTitle(tr.text);
    rec.ocr.titleQuery = query;
    log.push(`Title OCR ${tr.ms} ms, conf ${Math.round(tr.confidence)}: ${JSON.stringify(tr.text)} → "${query}"`);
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
    if (named) return finish(named, 'name');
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
    if (narrowed.length <= 1) return finish(narrowed[0] ?? named, 'name');
    rec.status = 'choose';
    rec.card = named;
    rec.candidates = narrowed.slice(0, 60);
    rec.method = 'name';
    rec.finish = finishFor(named, rec.parsed.foil);
    rec.foilRead = rec.parsed.foil;
  } catch (e) {
    rec.error = e instanceof Error ? e.message : String(e);
    log.push(`Error: ${rec.error}`);
  }
  rec.ms = Math.round(performance.now() - t0);
  return rec;
}
