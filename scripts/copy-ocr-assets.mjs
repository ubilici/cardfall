// Copies Tesseract.js worker, WASM core (LSTM-only builds, wasm embedded in the .wasm.js) and English language data
// into public/tesseract/<version>/ so the app works without any third-party CDN.
// The version is part of the path, so the service worker can cache these files forever.
import { mkdirSync, copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ver = (pkg) => JSON.parse(readFileSync(join(root, 'node_modules', pkg, 'package.json'), 'utf8')).version;
export const OCR_VERSION = `${ver('tesseract.js')}-${ver('tesseract.js-core')}`;
const outRoot = join(root, 'public', 'tesseract');
rmSync(outRoot, { recursive: true, force: true }); // drop older versions
const out = join(outRoot, OCR_VERSION);
mkdirSync(out, { recursive: true });

const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
];
for (const v of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  files.push([`node_modules/tesseract.js-core/${v}.wasm.js`, `${v}.wasm.js`]);
}
for (const [src, dst] of files) {
  const from = join(root, src);
  if (!existsSync(from)) {
    console.warn(`[copy-ocr-assets] missing ${src}`);
    continue;
  }
  copyFileSync(from, join(out, dst));
}
console.log(`[copy-ocr-assets] copied ${files.length} files to public/tesseract/${OCR_VERSION}`);
