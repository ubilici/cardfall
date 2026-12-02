import { describe, expect, it } from 'vitest';
import { backCameras, cameraScore } from '../src/cameraCheck';
import { rezoomPoints } from '../src/geometry';
import type { Quality } from '../src/imageproc';

const q = (overall: Quality['overall'], pxPerMm: number, sharpness = 0.4, level: Quality['overall'] = overall): Quality => ({
  sharpness,
  contrast: 120,
  glare: 0,
  pxPerMm,
  levels: { sharpness: level, contrast: level, glare: level, resolution: level },
  overall,
});

describe('cameraScore', () => {
  it('prefers better overall quality, then more pixels per mm', () => {
    expect(cameraScore(q('good', 8))).toBeGreaterThan(cameraScore(q('ok', 30)));
    expect(cameraScore(q('good', 20))).toBeGreaterThan(cameraScore(q('good', 10)));
    expect(cameraScore(q('bad', 40, 0.1))).toBeLessThan(cameraScore(q('ok', 6)));
  });
});

describe('backCameras', () => {
  it('drops front cameras', () => {
    const list = backCameras([
      { kind: 'videoinput', label: 'Front Camera', deviceId: 'f' },
      { kind: 'videoinput', label: 'Back Ultra Wide Camera', deviceId: 'u' },
      { kind: 'videoinput', label: 'Back Telephoto Camera', deviceId: 't' },
      { kind: 'audioinput', label: 'iPhone Microphone', deviceId: 'm' },
    ]);
    expect(list.map((d) => d.deviceId)).toEqual(['u', 't']);
  });
});

describe('rezoomPoints', () => {
  it('scales about the centre by the zoom ratio', () => {
    const out = rezoomPoints([{ x: 0.25, y: 0.5 }, { x: 0.5, y: 0.75 }], 1, 2);
    expect(out[0]).toEqual({ x: 0, y: 0.5 });
    expect(out[1]).toEqual({ x: 0.5, y: 1 });
    expect(rezoomPoints(rezoomPoints([{ x: 0.3, y: 0.6 }], 1, 2.5), 2.5, 1)[0].x).toBeCloseTo(0.3);
  });
});
