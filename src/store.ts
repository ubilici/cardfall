import type { CardRect, Point, Quad } from './geometry';
import type { Condition, CopyStatus, Site } from './inventory';

// ---------- Settings ---------------------------------------------------------------------

export type Sensitivity = 'low' | 'medium' | 'high';

/** Card drop: phone in the drop stand, cards captured as they land. Free scan: tap a card on screen to read it. */
export type ScanMode = 'drop' | 'free';

export interface Settings {
  scanMode: ScanMode;
  deviceId?: string;
  /** Requested camera stream height (landscape terms). */
  resolution: 1080 | 1440 | 2160;
  sensitivity: Sensitivity;
  /** Frame must be still this long after motion before a capture. */
  stableMs: number;
  /** Review window length. */
  reviewMs: number;
  /** Show OCR crops / raw text in the review panel (only while `advanced` is on). */
  showDebug: boolean;
  /** Shows the advanced tools: scan log, tuning settings, debug info, calibration details. */
  advanced: boolean;
  /** Status and condition given to newly scanned copies. */
  defaultStatus: CopyStatus;
  defaultCondition: Condition;
  /** Off = every scan is non-foil (unless the printing only exists as foil). */
  detectFoil: boolean;
  sound: boolean;
  /** 0–1 */
  volume: number;
  /** Stores whose prices are shown, counted in totals and used for the price sound (at least one). */
  sites: Site[];
}

/** Same order as `SITES` in inventory.ts (kept here so this module stays free of runtime imports). */
const ALL_SITES: Site[] = ['cardmarket', 'tcgplayer', 'cardkingdom'];

const SETTINGS_KEY = 'cardfall.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  scanMode: 'drop',
  resolution: 1080,
  sensitivity: 'medium',
  stableMs: 300,
  reviewMs: 1500,
  showDebug: true,
  advanced: false,
  defaultStatus: 'keep',
  defaultCondition: 'NM',
  detectFoil: true,
  sound: true,
  volume: 0.8,
  sites: [...ALL_SITES],
};

/** The enabled price stores in display order; all of them if the setting is empty or broken. */
export function priceSites(s: Pick<Settings, 'sites'>): Site[] {
  const on = ALL_SITES.filter((x) => Array.isArray(s.sites) && s.sites.includes(x));
  return on.length ? on : [...ALL_SITES];
}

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
export const DEFAULT_COLLECTOR_ROI: CardRect = { u0: 0.035, v0: 0.912, u1: 0.5, v1: 0.985 };
/** Earlier default: too tight at the top — a card landing ~1 mm off cut the number line in half. */
const OLD_COLLECTOR_ROI: CardRect = { u0: 0.035, v0: 0.928, u1: 0.5, v1: 0.99 };
const sameRect = (a: CardRect, b: CardRect) => a.u0 === b.u0 && a.v0 === b.v0 && a.u1 === b.u1 && a.v1 === b.v1;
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
    if (!(c?.version === 1 && c.corners?.length === 4)) return null;
    // Calibrations that kept the old default read region move to the new one (user-adjusted ones stay).
    if (c.collectorRoi && sameRect(c.collectorRoi, OLD_COLLECTOR_ROI)) c.collectorRoi = { ...DEFAULT_COLLECTOR_ROI };
    return c;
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
