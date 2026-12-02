import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkgVersion = (name: string) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version as string;
/** Must match scripts/copy-ocr-assets.mjs (folder name under public/tesseract). */
const ocrVersion = `${pkgVersion('tesseract.js')}-${pkgVersion('tesseract.js-core')}`;

function version() {
  const pkg = process.env.npm_package_version ?? '0.0.0';
  try {
    return `${pkg}+${execSync('git rev-parse --short HEAD').toString().trim()}`;
  } catch {
    return pkg;
  }
}

// HTTPS=1 npm run dev → self-signed HTTPS on the LAN so a phone can open the camera.
export default defineConfig({
  base: './',
  plugins: process.env.HTTPS ? [basicSsl()] : [],
  define: { __APP_VERSION__: JSON.stringify(version()), __OCR_VERSION__: JSON.stringify(ocrVersion) },
  build: {
    target: 'es2020',
    // Second page: the replay tool for debug exports (replay.html).
    rollupOptions: { input: { main: 'index.html', replay: 'replay.html' } },
  },
});
