import type { CardRect, Point, Quad } from './geometry';
import type { Condition, CopyStatus } from './inventory';

// ---------- Settings ---------------------------------------------------------------------

export type Sensitivity = 'low' | 'medium' | 'high';

export interface Settings {
  deviceId?: string;
  /** Requested camera stream height (landscape terms). */
  resolution: 1080 | 1440 | 2160;
  sensitivity: Sensitivity;
  /** Frame must be still this long after motion before a capture. */
  stableMs: number;
  /** Review window length. */
  reviewMs: number;
  /** Show OCR crops / raw text in the review panel. */
  showDebug: boolean;
  /** Status and condition given to newly scanned copies. */
  defaultStatus: CopyStatus;
  defaultCondition: Condition;
  /** Off = every scan is non-foil (unless the printing only exists as foil). */
  detectFoil: boolean;
  sound: boolean;
  /** 0–1 */
  volume: number;
}

const SETTINGS_KEY = 'cardfall.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  resolution: 1080,
  sensitivity: 'medium',
  stableMs: 300,
  reviewMs: 1500,
  showDebug: true,
  defaultStatus: 'keep',
  defaultCondition: 'NM',
  detectFoil: true,
  sound: true,
  volume: 0.8,
};

export function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

// ---------- Calibration ------------------------------------------------------------------

/**
 * Default regions on an M15+ frame card (63×88 mm), in normalised card coordinates.
 * Collector info: two lines in the bottom-left border ("0123 R" / "SET • EN ✎ Artist").
 */
export const DEFAULT_COLLECTOR_ROI: CardRect = { u0: 0.035, v0: 0.928, u1: 0.5, v1: 0.99 };
export const DEFAULT_TITLE_ROI: CardRect = { u0: 0.07, v0: 0.045, u1: 0.74, v1: 0.105 };

export interface Calibration {
  version: 1;
  /** Card corners TL, TR, BR, BL normalised to the video frame (0–1). */
  corners: [Point, Point, Point, Point];
  videoW: number;
  videoH: number;
  zoom?: number;
  collectorRoi: CardRect;
  titleRoi: CardRect;
  savedAt: string;
}

const CAL_KEY = 'cardfall.calibration.v1';

export function loadCalibration(): Calibration | null {
  try {
    const c = JSON.parse(localStorage.getItem(CAL_KEY) ?? 'null') as Calibration | null;
    return c?.version === 1 && c.corners?.length === 4 ? c : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Calibration) {
  localStorage.setItem(CAL_KEY, JSON.stringify(c));
}

export function clearCalibration() {
  localStorage.removeItem(CAL_KEY);
}

/** Corners in pixel coordinates for the current video size. */
export function cornersPx(c: Calibration, videoW: number, videoH: number): Quad {
  return c.corners.map((p) => ({ x: p.x * videoW, y: p.y * videoH })) as Quad;
}

export function aspectMismatch(c: Calibration, videoW: number, videoH: number): boolean {
  return Math.abs(c.videoW / c.videoH - videoW / videoH) > 0.02;
}
