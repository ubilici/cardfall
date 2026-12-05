// Finds a card in a camera frame and decides which end is the title. Used by Auto calibration (Card drop
// mode) and by every tap in Free scan mode.
import type { FrameGrabber } from './camera';
import { detectCard, flipQuad } from './cornerDetect';
import type { CardRect, Point } from './geometry';
import { CardGeometry, prepareCollector, readCollectorPass } from './recognize';
import { knownSetCodes } from './scryfall';
import { DEFAULT_COLLECTOR_ROI, DEFAULT_TITLE_ROI, type Calibration } from './store';

/** Card outline in a grabbed frame (video px), found on a ≤480 px copy; null if there is no card. */
export function findCardQuad(frame: HTMLCanvasElement): Point[] | null {
  const vw = frame.width,
    vh = frame.height;
  if (!vw || !vh) return null;
  const scale = Math.min(1, 480 / Math.max(vw, vh));
  const small = document.createElement('canvas');
  small.width = Math.round(vw * scale);
  small.height = Math.round(vh * scale);
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(frame, 0, 0, small.width, small.height);
  const rgba = sctx.getImageData(0, 0, small.width, small.height).data;
  const gray = new Uint8ClampedArray(small.width * small.height);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  const found = detectCard({ w: small.width, h: small.height, data: gray });
  return found ? found.quad.map((p) => ({ x: p.x / scale, y: p.y / scale })) : null;
}

/** Geometry for corners in video px (null when they don't form a usable card shape). */
export function geometryForCorners(
  corners: Point[],
  vw: number,
  vh: number,
  collectorRoi: CardRect = DEFAULT_COLLECTOR_ROI,
  titleRoi: CardRect = DEFAULT_TITLE_ROI,
): CardGeometry | null {
  if (corners.length !== 4 || !vw || !vh) return null;
  try {
    return new CardGeometry(
      {
        version: 1,
        corners: corners.map((p) => ({ x: p.x / vw, y: p.y / vh })) as Calibration['corners'],
        videoW: vw,
        videoH: vh,
        collectorRoi,
        titleRoi,
        savedAt: '',
      },
      vw,
      vh,
    );
  } catch {
    return null;
  }
}

/** How readable the collector line is with this orientation (set + number found ≫ confidence). */
async function orientationScore(grabber: FrameGrabber, geom: CardGeometry | null): Promise<number> {
  if (!geom) return -1;
  try {
    const roi = geom.cal.collectorRoi;
    const b = geom.roiBox(roi);
    const imgs = prepareCollector(geom.warpForOcr(grabber.region(b.x, b.y, b.w, b.h), roi));
    const r = await readCollectorPass('binary', imgs.binCanvas, imgs, await knownSetCodes());
    const p = r.parsed;
    return (p.setCandidates.length ? 2 : 0) + (p.numberCandidates.length ? 2 : 0) + (p.lang ? 1 : 0) + r.ocr.confidence / 200;
  } catch {
    return 0;
  }
}

/**
 * Of a card outline and its 180° turn, the one whose collector line reads better (in the frame last grabbed
 * by `grabber`). `sure` is false when both read the same (the title side is a guess).
 */
export async function pickTitleSide(
  grabber: FrameGrabber,
  quad: Point[],
  vw: number,
  vh: number,
  collectorRoi: CardRect = DEFAULT_COLLECTOR_ROI,
  titleRoi: CardRect = DEFAULT_TITLE_ROI,
): Promise<{ quad: Point[]; sure: boolean }> {
  const flipped = flipQuad(quad);
  const [up, down] = await Promise.all([
    orientationScore(grabber, geometryForCorners(quad, vw, vh, collectorRoi, titleRoi)),
    orientationScore(grabber, geometryForCorners(flipped, vw, vh, collectorRoi, titleRoi)),
  ]);
  return { quad: down > up ? flipped : quad, sure: down !== up };
}
