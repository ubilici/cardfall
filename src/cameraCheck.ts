// "Best camera": try every back camera on the card lying in the zone and keep the one that reads best.

import type { Level, Quality } from './imageproc';

const RANK: Record<Level, number> = { bad: 0, ok: 1, good: 2 };

/**
 * Higher is better. Overall quality dominates, then the individual levels; within the same levels
 * more pixels per mm (sharper text for OCR) and crisper edges win.
 */
export function cameraScore(q: Quality): number {
  const levels = Object.values(q.levels).reduce((s, l) => s + RANK[l], 0);
  return RANK[q.overall] * 100 + levels * 10 + Math.min(q.pxPerMm, 40) / 4 + Math.min(q.sharpness, 1) * 5;
}

/** Back cameras only (labels are known once camera permission was granted). */
export function backCameras(devices: { kind: string; label: string; deviceId: string }[]) {
  return devices.filter((d) => d.kind === 'videoinput' && !/front|user|facetime|selfie/i.test(d.label));
}
