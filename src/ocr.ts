import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';

// All Tesseract assets are self-hosted under ./tesseract (copied from node_modules at build time).
const base = () => new URL(`${import.meta.env.BASE_URL}tesseract/${__OCR_VERSION__}/`, location.href).href;

/** Characters that can appear in the collector info. Artist names get mangled, which is fine. */
const COLLECTOR_WHITELIST = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz/•★*-. ';

let workerPromise: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

export type OcrStatus = (msg: string, progress?: number) => void;

export function initOcr(onStatus?: OcrStatus): Promise<Worker> {
  if (!workerPromise) {
    const b = base();
    workerPromise = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: b + 'worker.min.js',
      corePath: b,
      langPath: b,
      gzip: true,
      cacheMethod: 'write',
      logger: (m) => onStatus?.(m.status, m.progress),
    }).catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn, fn);
  queue = p.catch(() => undefined);
  return p;
}

export interface OcrWord {
  text: string;
  line: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrResult {
  text: string;
  confidence: number;
  ms: number;
  words: OcrWord[];
}

async function run(img: HTMLCanvasElement, params: Record<string, string>): Promise<OcrResult> {
  const worker = await initOcr();
  return exclusive(async () => {
    const t0 = performance.now();
    await worker.setParameters({ user_defined_dpi: '300', preserve_interword_spaces: '1', ...params });
    const { data } = await worker.recognize(img, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    let line = 0;
    for (const b of data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines) {
          for (const w of l.words) words.push({ text: w.text, line, bbox: w.bbox });
          line++;
        }
    return { text: data.text.trim(), confidence: data.confidence, ms: Math.round(performance.now() - t0), words };
  });
}

export function ocrCollector(img: HTMLCanvasElement, whitelist = true): Promise<OcrResult> {
  return run(img, {
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    tessedit_char_whitelist: whitelist ? COLLECTOR_WHITELIST : '',
  });
}

export function ocrTitle(img: HTMLCanvasElement): Promise<OcrResult> {
  return run(img, { tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '' });
}
