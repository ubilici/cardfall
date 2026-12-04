// Synthetic drop-stand camera feeds for the e2e tests: a mock card (modern frame with a
// collector line) on a table, rendered by Chromium and saved as MJPEG for Chromium's fake camera.
// Portrait 720x1280 (or scaled), like a phone held above the scanning zone.

import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CACHE = join(dirname(fileURLToPath(import.meta.url)), '.cache');
/** Bump when the scenes change so cached feeds are rebuilt. */
const SCENE_VERSION = 4;
const W = 720;
const H = 1280;

export interface SceneOptions {
  /** Separator between set code and language: "•" non-foil, "★" foil, "" none (unreadable → "Foil?"). */
  sep?: string;
  /** No collector line (pre-2015 frame): forces the name fallback. */
  noCollector?: boolean;
  /** Device pixel ratio of the render: 1 → 720p, 1.5 → 1080p. */
  scale?: number;
  /** Frames the card lies still before the feed loops (≈30 fps). The loop = a new card drop. */
  stillFrames?: number;
  /** Card upside down (title towards the bottom of the picture). */
  upsideDown?: boolean;
}

function html(cardY: number, show: boolean, o: SceneOptions) {
  const collector = o.noCollector
    ? '<div class="c2">Illus. Anson Maddocks</div>'
    : `<div class="c1">0168 C</div><div class="c2">DOM ${o.sep ?? '•'} EN &nbsp;Kev Walker</div>`;
  return `
<style>
 body{margin:0;width:${W}px;height:${H}px;background:radial-gradient(circle at 40% 30%,#6b5a45,#3a2f24);overflow:hidden;font-family:'DejaVu Sans',sans-serif}
 .wrap{position:absolute;left:110px;top:${cardY}px;width:504px;height:704px;transform:perspective(1400px) rotateX(8deg) rotateZ(${o.upsideDown ? 177 : -3}deg);display:${show ? 'block' : 'none'}}
 .card{position:absolute;inset:0;background:#111;border-radius:22px}
 .frame{position:absolute;left:22px;right:22px;top:22px;bottom:50px;background:#2e6b3a;border-radius:8px}
 .title{position:absolute;left:30px;right:30px;top:32px;height:40px;background:#e9e2cf;border-radius:6px;font:600 25px 'DejaVu Serif',serif;line-height:40px;padding-left:12px;color:#111}
 .art{position:absolute;left:36px;right:36px;top:80px;height:300px;background:linear-gradient(135deg,#1d3d24,#83b36b,#2c5131)}
 .type{position:absolute;left:30px;right:30px;top:388px;height:36px;background:#e9e2cf;border-radius:6px}
 .text{position:absolute;left:36px;right:36px;top:430px;height:200px;background:#efe8d8}
 .c1,.c2{position:absolute;left:24px;color:#f2f2f2;font:600 12px 'DejaVu Sans Mono',monospace;letter-spacing:0.5px}
 .c1{top:660px}.c2{top:676px}
 .m{position:absolute;width:1px;height:1px}
</style>
<div class="wrap"><div class="card">
 <div class="frame"></div><div class="title">Llanowar Elves</div>
 <div class="art"></div><div class="type"></div><div class="text"></div>${collector}
 <div class="m" id="tl" style="left:0;top:0"></div><div class="m" id="tr" style="right:0;top:0"></div>
 <div class="m" id="br" style="right:0;bottom:0"></div><div class="m" id="bl" style="left:0;bottom:0"></div>
</div></div>`;
}

export const FEEDS: Record<string, SceneOptions> = {
  'dot-720.mjpeg': { sep: '•', stillFrames: 240 },
  'star-1080.mjpeg': { sep: '★', scale: 1.5 },
  'nosep-720.mjpeg': { sep: '' },
  'old-720.mjpeg': { noCollector: true },
  'upside-down-720.mjpeg': { upsideDown: true, stillFrames: 30 },
};

/** Renders all feeds (empty table → card slides in → card lies still) + a still frame + the card corners. */
export async function buildScenes() {
  mkdirSync(CACHE, { recursive: true });
  const marker = join(CACHE, `scenes-${SCENE_VERSION}`);
  if (existsSync(marker)) return;
  const browser = await chromium.launch();
  try {
    for (const [file, o] of Object.entries(FEEDS)) {
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: o.scale ?? 1 });
      // CI Chromium occasionally fails a capture ("Unable to capture screenshot"): retry a few times.
      const shot = async (y: number, show: boolean) => {
        for (let attempt = 1; ; attempt++) {
          try {
            await page.setContent(html(y, show, o));
            return await page.screenshot({ type: 'jpeg', quality: 90 });
          } catch (e) {
            if (attempt >= 4) throw e;
            await page.waitForTimeout(250 * attempt);
          }
        }
      };
      const frames: Buffer[] = [];
      for (let i = 0; i < 15; i++) frames.push(await shot(0, false));
      for (let i = 0; i < 8; i++) frames.push(await shot(-700 + i * 105, true));
      const still = await shot(170, true);
      for (let i = 0; i < (o.stillFrames ?? 45); i++) frames.push(still);
      writeFileSync(join(CACHE, file), Buffer.concat(frames));
      if (file === 'dot-720.mjpeg' || file === 'upside-down-720.mjpeg') {
        // A feed that is only the card lying still (calibration tests) + its true corners.
        const tag = file === 'dot-720.mjpeg' ? '' : '-upside-down';
        writeFileSync(join(CACHE, `still${tag}-720.mjpeg`), still);
        await page.setContent(html(170, true, o));
        const corners = await page.evaluate(() =>
          ['tl', 'tr', 'br', 'bl'].map((id) => {
            const r = document.getElementById(id)!.getBoundingClientRect();
            return { x: r.left / 720, y: r.top / 1280 };
          }),
        );
        writeFileSync(join(CACHE, `corners${tag}.json`), JSON.stringify(corners));
      }
      await page.close();
    }
    writeFileSync(marker, '');
  } finally {
    await browser.close();
  }
}
