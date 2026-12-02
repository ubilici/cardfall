// Backup / restore of everything that lives only on this device: inventory, settings, calibration.
// The inventory is in IndexedDB, which browsers may clear (Safari: after 7 days without use for
// sites not added to the home screen), so a downloadable backup + persistent storage matter.

import { allItems, importItems, isInventoryItem, type InventoryItem } from './inventory';
import { loadCalibration, loadSettings, saveCalibration, saveSettings, type Calibration, type Settings } from './store';

export interface BackupFile {
  app: 'cardfall';
  kind: 'backup';
  version: 1;
  exportedAt: string;
  inventory: InventoryItem[];
  settings?: Partial<Settings>;
  calibration?: Calibration | null;
}

const LAST_BACKUP_KEY = 'cardfall.lastBackup';

export function makeBackup(): BackupFile {
  // deviceId is specific to this phone's camera list: not useful elsewhere.
  const { deviceId: _ignored, ...settings } = loadSettings();
  return {
    app: 'cardfall',
    kind: 'backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    inventory: allItems(),
    settings,
    calibration: loadCalibration(),
  };
}

export function backupBlob(): Blob {
  const b = makeBackup();
  localStorage.setItem(LAST_BACKUP_KEY, b.exportedAt);
  return new Blob([JSON.stringify(b)], { type: 'application/json' });
}

export function lastBackupAt(): Date | null {
  const v = localStorage.getItem(LAST_BACKUP_KEY);
  return v ? new Date(v) : null;
}

/** Validates a parsed backup file. Throws a readable error when it is not one. */
export function parseBackup(json: unknown): BackupFile {
  const b = json as BackupFile;
  if (!b || b.app !== 'cardfall' || b.kind !== 'backup') throw new Error('Not a Cardfall backup file.');
  if (b.version !== 1) throw new Error(`Unsupported backup version ${String(b.version)}.`);
  if (!Array.isArray(b.inventory)) throw new Error('Backup has no inventory.');
  const bad = b.inventory.filter((i) => !isInventoryItem(i)).length;
  if (bad) throw new Error(`Backup contains ${bad} invalid entries.`);
  return b;
}

export interface RestoreResult {
  copies: number;
  settingsRestored: boolean;
  calibrationRestored: boolean;
}

/**
 * Restores a backup. Inventory is merged or replaced; settings are taken over (except the camera
 * choice); calibration only when this device has none (it belongs to a phone + holder setup).
 */
export async function restoreBackup(b: BackupFile, mode: 'merge' | 'replace'): Promise<RestoreResult> {
  const copies = await importItems(b.inventory, mode);
  let settingsRestored = false;
  if (b.settings) {
    const cur = loadSettings();
    const next = { ...cur, ...b.settings, deviceId: cur.deviceId };
    if (JSON.stringify(next) !== JSON.stringify(cur)) {
      saveSettings(next);
      settingsRestored = true;
    }
  }
  let calibrationRestored = false;
  if (b.calibration && !loadCalibration()) {
    saveCalibration(b.calibration);
    calibrationRestored = true;
  }
  return { copies, settingsRestored, calibrationRestored };
}

// ---- persistent storage ----------------------------------------------------------------

export type PersistState = 'persistent' | 'best-effort' | 'unsupported';

export async function persistState(): Promise<PersistState> {
  if (!navigator.storage?.persisted) return 'unsupported';
  return (await navigator.storage.persisted()) ? 'persistent' : 'best-effort';
}

/** Asks the browser not to evict our data. Chrome decides silently (installed/used sites get it). */
export async function requestPersistence(): Promise<PersistState> {
  try {
    if (navigator.storage?.persist && (await navigator.storage.persist())) return 'persistent';
  } catch {
    /* ignore */
  }
  return persistState();
}
