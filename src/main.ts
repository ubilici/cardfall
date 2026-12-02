import './style.css';
import { Camera, FrameGrabber } from './camera';
import { MotionDetector, type MotionState } from './motion';
import { addCopy, allItems, findCopy, formatMoney, loadInventory, onInventoryChange, removeCopy, totals } from './inventory';
import { initOcr } from './ocr';
import { requestPersistence } from './backup';
import { refreshInventoryPrices } from './prices';
import { configureSound, playShutter, unlockAudio } from './sound';
import { CardGeometry, captureFrame, recognize, type Capture, type Recognition } from './recognize';
import { knownSetCodes } from './scryfall';
import { addEntry, allEntries, entryFromRecognition, loadSession, removeEntry, setExportContext, updateEntry, type ScanEntry } from './session';
import { rezoomPoints } from './geometry';
import { aspectMismatch, loadCalibration, loadSettings, saveCalibration, saveSettings, type Calibration } from './store';
import { CalibrationView } from './ui/calibrate';
import { creditLine } from './ui/credit';
import { detectDevice, gateFor, isStandalone, showGate, topInset } from './ui/gate';
import { $, toast } from './ui/dom';
import { bump, flyTo, shutter, tickNumber } from './ui/fx';
import { LogView } from './ui/log';
import { InventoryView } from './ui/inventory';
import { fitCanvas, strokePoly, VideoMapper } from './ui/overlay';
import { qualityView } from './ui/quality';
import { ReviewView } from './ui/review';
import { SettingsView } from './ui/settings';

const settings = loadSettings();
let calibration: Calibration | null = loadCalibration();
let geom: CardGeometry | null = null;

const video = $('#video') as HTMLVideoElement;
const stage = $('#stage');
const overlay = $('#overlay') as HTMLCanvasElement;
const statusEl = $('#status');
const meterEl = $('#meter').firstElementChild as HTMLElement;
const qualityEl = $('#quality');
const counterEl = $('#counter');
const undoBtn = $('#btn-undo') as HTMLButtonElement;
const torchBtn = $('#btn-torch') as HTMLButtonElement;

const camera = new Camera(video);
const grabber = new FrameGrabber();
const mapper = new VideoMapper(video, stage);
const motion = new MotionDetector(video, () => geom?.zone() ?? null);
motion.sensitivity = settings.sensitivity;
motion.stableMs = settings.stableMs;

configureSound({ enabled: settings.sound, volume: settings.volume });
const calibView = new CalibrationView(camera, stage);
calibView.advanced = settings.advanced;
const review = new ReviewView();
review.showDebug = settings.advanced && settings.showDebug;
const logView = new LogView(() => closePanel());
const settingsView = new SettingsView(settings, camera, onSettingsChange, () => closePanel(), () => openPanel(logView), changeZoom);
const inventoryView = new InventoryView(() => closePanel());
document.getElementById('app')!.append(calibView.el, review.el, logView.el, settingsView.el, inventoryView.el);

let ocrStatus = '';
let processing = 0;
const captureQueue: Capture[] = [];
const reviewQueue: { entry: ScanEntry; rec: Recognition }[] = [];
let panelOpen = false;

// ---- status ---------------------------------------------------------------------------

const STATE_TEXT: Record<MotionState, string> = {
  idle: 'Waiting for card',
  motion: 'Motion…',
  settling: 'Settling…',
  paused: 'Paused',
  stopped: 'Stopped',
};

function updateStatus() {
  let text = STATE_TEXT[motion.state];
  let cls = motion.state;
  if (!calibration) {
    text = 'Not calibrated';
    cls = 'stopped';
  } else if (processing || captureQueue.length) {
    text = `Reading… ${captureQueue.length ? `(+${captureQueue.length})` : ''}`;
    cls = 'settling';
  }
  if (ocrStatus) text += ` · ${ocrStatus}`;
  statusEl.textContent = text;
  statusEl.className = `pill ${cls}`;
}
motion.onState = updateStatus;

// Bottom-left counter: card count + per-site totals (each in its own currency), counting up on change.
const countEl = $('#c-count');
const totalEls = { cardmarket: $('#t-cm'), tcgplayer: $('#t-tcg'), cardkingdom: $('#t-ck') };
let shownCount = 0;
const shownTotals = { cardmarket: 0, tcgplayer: 0, cardkingdom: 0 };
function updateCounter() {
  const items = allItems();
  const n = items.reduce((sum, i) => sum + i.copies.length, 0);
  tickNumber(countEl, shownCount, n, (v) => `${Math.round(v)} card${Math.round(v) === 1 ? '' : 's'}`);
  shownCount = n;
  for (const t of totals(items)) {
    const el = totalEls[t.site];
    const prefix = t.site === 'cardkingdom' ? 'CK ' : '';
    tickNumber(el, shownTotals[t.site], t.total, (v) => prefix + formatMoney(v, t.currency));
    shownTotals[t.site] = t.total;
  }
}

// ---- geometry -------------------------------------------------------------------------

function rebuildGeometry() {
  geom = null;
  if (!calibration || !camera.width) return;
  if (aspectMismatch(calibration, camera.width, camera.height)) {
    toast('Camera picture changed shape since calibration — please recalibrate.');
    openCalibration();
    return;
  }
  try {
    geom = new CardGeometry(calibration, camera.width, camera.height);
  } catch {
    geom = null;
  }
}

// ---- capture → recognise → review ----------------------------------------------------


motion.onCapture = () => {
  if (!geom) return;
  shutter();
  playShutter();
  captureQueue.push(captureFrame(video, grabber, geom));
  updateStatus();
  void processQueue();
};

async function processQueue() {
  if (processing) return;
  processing++;
  try {
    while (captureQueue.length) {
      const cap = captureQueue.shift()!;
      updateStatus();
      const rec = await recognize(cap, { detectFoil: settings.detectFoil });
      const entry = entryFromRecognition(cap.id, cap.thumb, rec);
      addEntry(entry);
      if (rec.empty) {
        toast('No card text found — empty zone? (kept in the scan log)');
        continue;
      }
      reviewQueue.push({ entry, rec });
      void pumpReview();
    }
  } catch (e) {
    console.error(e);
    toast(`Recognition error: ${e instanceof Error ? e.message : e}`);
  } finally {
    processing--;
    updateStatus();
  }
}

let reviewing = false;
async function pumpReview() {
  if (reviewing) return;
  reviewing = true;
  while (reviewQueue.length) {
    const { entry, rec } = reviewQueue.shift()!;
    const res = await review.show(entry, rec, settings.reviewMs);
    if (res.removed) removeEntry(entry.id);
    else if (res.card) {
      const handle = addCopy(res.card, {
        finish: res.finish,
        condition: settings.defaultCondition,
        status: settings.defaultStatus,
        ckPrice: res.ck,
        ckBuylist: res.ckBuylist,
      });
      updateEntry(entry.id, { ...res.entry, inventory: handle });
      askPersistenceOnce();
      showUndo(entry.id);
      // Card shrinks into the counter; the numbers count up meanwhile.
      if (res.fly) void flyTo(res.fly.src, res.fly.rect, counterEl).then(() => bump(counterEl));
    } else updateEntry(entry.id, res.entry);
  }
  reviewing = false;
}

review.onInteract = (active) => {
  if (active) motion.pause();
  else if (!panelOpen && !userPaused) motion.resume();
};

// ---- tap the centre of the picture: pause / resume automatic capture --------------------

let userPaused = false;
const pauseBadge = $('#pause-badge');
function setUserPaused(on: boolean) {
  userPaused = on;
  pauseBadge.hidden = !on;
  if (on) motion.pause();
  else if (!panelOpen && !review.isOpen) motion.resume();
  updateStatus();
}
stage.addEventListener('click', (e) => {
  if (!geom || panelOpen || review.isOpen || !$('#start').hidden) return;
  const r = stage.getBoundingClientRect();
  const dx = Math.abs(e.clientX - (r.left + r.width / 2)) / r.width;
  const dy = Math.abs(e.clientY - (r.top + r.height / 2)) / r.height;
  if (dx < 0.25 && dy < 0.2) setUserPaused(!userPaused); // the central half-width × 40%-height area
});

/** First card in the inventory: ask the browser to keep our storage (no prompt in Chrome/Safari). */
function askPersistenceOnce() {
  if (localStorage.getItem('cardfall.persistAsked')) return;
  localStorage.setItem('cardfall.persistAsked', '1');
  void requestPersistence();
}

let undoTimer = 0;
let undoId = '';
function showUndo(id: string) {
  undoId = id;
  undoBtn.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = window.setTimeout(() => (undoBtn.hidden = true), 6000);
}
undoBtn.onclick = () => {
  const e = allEntries().find((x) => x.id === undoId);
  const holder = e?.inventory ? findCopy(e.inventory.copyId) : undefined;
  if (holder) removeCopy(holder.key, e!.inventory!.copyId);
  if (undoId) removeEntry(undoId);
  undoBtn.hidden = true;
  toast('Last card removed');
};

// ---- overlay + quality ----------------------------------------------------------------

const STATE_COLOR: Record<MotionState, string> = {
  idle: '#3ddc97',
  motion: '#ff5d5d',
  settling: '#ffd166',
  paused: '#8892a6',
  stopped: '#8892a6',
};

function drawOverlay() {
  requestAnimationFrame(drawOverlay);
  if (!calibView.el.hidden) return;
  const ctx = fitCanvas(overlay);
  meterEl.style.width = `${Math.min(100, motion.level * 1000)}%`;
  if (!geom) return;
  const loc = (q: { x: number; y: number }[]) => q.map((p) => mapper.toLocal(p));
  strokePoly(ctx, loc(geom.quad), STATE_COLOR[motion.state], 3);
  strokePoly(ctx, loc(geom.roiQuad(geom.cal.collectorRoi)), '#4cc9f0', 1.5, [5, 4]);
  strokePoly(ctx, loc(geom.roiQuad(geom.cal.titleRoi)), '#f72585', 1.5, [5, 4]);
}

function pollQuality() {
  if (geom && camera.width && motion.state === 'idle' && !processing && calibView.el.hidden && !review.isOpen) {
    grabber.grab(video);
    const b = geom.roiBox(geom.cal.collectorRoi);
    const q = geom.quality(grabber.region(b.x, b.y, b.w, b.h), geom.cal.collectorRoi);
    // Simple mode shows only problems; Advanced shows every measurement chip.
    qualityEl.replaceChildren(qualityView(q, false, !settings.advanced));
  }
}

// ---- panels ---------------------------------------------------------------------------

function openCalibration() {
  closePanel();
  panelOpen = true;
  motion.pause();
  calibView.show(calibration);
}

calibView.onSave = (cal) => {
  calibration = cal;
  setUserPaused(false);
  saveCalibration(cal);
  panelOpen = false;
  rebuildGeometry();
  startMotion(true);
  toast('Calibration saved');
};
/**
 * Zoom from Settings: the picture scales about its centre, so the calibrated corners are scaled the
 * same way and the scanner keeps working without recalibrating (worth a check afterwards).
 */
function changeZoom(z: number) {
  if (calibration) {
    const from = calibration.zoom ?? camera.zoom ?? camera.caps.zoom?.min ?? 1;
    calibration = { ...calibration, zoom: z, corners: rezoomPoints(calibration.corners, from, z) as Calibration['corners'] };
    saveCalibration(calibration);
    rebuildGeometry();
  }
  void camera.setZoom(z).then(
    () => motion.resetReference(), // the new view of the zone is not a new card
    () => undefined,
  );
}

calibView.switchCamera = async (deviceId) => {
  settings.deviceId = deviceId;
  saveSettings(settings);
  await camera.start(settings);
  torchBtn.hidden = !camera.caps.torch;
  torchBtn.classList.remove('on');
};
calibView.onCancel = () => {
  panelOpen = false;
  void ensureCameraLive();
  if (calibration) startMotion(false);
  updateStatus();
};

function startMotion(resetRef: boolean) {
  if (!geom) return;
  if (motion.state === 'stopped') motion.start();
  else if (motion.state === 'paused' && !userPaused) motion.resume();
  if (resetRef) motion.resetReference();
  updateStatus();
}

function openPanel(p: LogView | SettingsView | InventoryView) {
  closePanel();
  panelOpen = true;
  motion.pause();
  p.show();
}

function closePanel() {
  logView.hide();
  settingsView.hide();
  inventoryView.hide();
  if (panelOpen && calibView.el.hidden) {
    panelOpen = false;
    if (!review.isOpen && !userPaused) motion.resume();
  }
  void ensureCameraLive();
  updateStatus();
}

/**
 * Mobile browsers pause a video that sits under a full-screen panel or in a background tab, and may
 * end the camera track altogether. Bring it back: replay the video, or reopen the camera.
 */
let reviving = false;
async function ensureCameraLive() {
  if (!camera.stream || reviving) return;
  reviving = true;
  try {
    const track = camera.track;
    if (!track || track.readyState === 'ended' || !camera.stream.active) {
      await startCamera();
    } else if (video.paused) {
      await video.play().catch(() => undefined);
    }
    motion.restartLoop();
  } catch (e) {
    console.warn('camera revive failed', e);
  } finally {
    reviving = false;
  }
}

async function onSettingsChange(s: typeof settings, cameraChanged: boolean) {
  motion.sensitivity = s.sensitivity;
  motion.stableMs = s.stableMs;
  review.showDebug = s.advanced && s.showDebug;
  calibView.advanced = s.advanced;
  if (!s.advanced) qualityEl.replaceChildren();
  configureSound({ enabled: s.sound, volume: s.volume });
  if (cameraChanged) {
    await startCamera();
    settingsView.show();
  }
}

$('#btn-calibrate').onclick = openCalibration;
counterEl.onclick = () => openPanel(inventoryView);
$('#btn-settings').onclick = () => openPanel(settingsView);
$('#btn-scan').onclick = () => {
  if (!geom) return openCalibration();
  motion.forceCapture();
};
torchBtn.onclick = async () => {
  await camera.setTorch(!camera.torchOn).catch(() => toast('Torch not available'));
  torchBtn.classList.toggle('on', camera.torchOn);
};

// ---- startup --------------------------------------------------------------------------

async function keepAwake() {
  try {
    await (navigator as any).wakeLock?.request('screen');
  } catch {
    /* not supported / denied */
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && camera.stream) {
    void keepAwake();
    void ensureCameraLive();
  }
});
// Safety net: if the video stalls while scanning (no panel open), revive it.
setInterval(() => {
  if (!panelOpen && document.visibilityState === 'visible' && camera.stream && video.paused) void ensureCameraLive();
}, 2000);

async function startCamera() {
  motion.stop();
  await camera.start(settings);
  torchBtn.hidden = !camera.caps.torch;
  if (calibration?.zoom && camera.caps.zoom) await camera.setZoom(calibration.zoom).catch(() => undefined);
  rebuildGeometry();
  if (!calibration) openCalibration();
  else if (geom) startMotion(true);
  updateStatus();
}

$('#btn-start').onclick = async () => {
  unlockAudio(); // first user gesture: allowed to start audio
  const err = $('#start-error');
  err.textContent = '';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera API unavailable. Open the app over HTTPS.');
    await startCamera();
    $('#start').hidden = true;
    void keepAwake();
  } catch (e) {
    err.textContent = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
};

// Browsers may suspend audio again (background tab, iOS): any tap resumes it.
document.addEventListener('pointerdown', () => unlockAudio(), { passive: true });

// No text selection / long-press menu outside form fields (CSS covers most browsers; this covers the rest).
const isField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select');
document.addEventListener('selectstart', (e) => !isField(e.target) && e.preventDefault());
document.addEventListener('contextmenu', (e) => !isField(e.target) && e.preventDefault());

// Offline support for the installed app (production builds only, so dev never serves stale code).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('SW registration failed', e));
}

$('#start-credit').append(creditLine());
{
  const gate = gateFor(detectDevice(), isStandalone(), location.search, topInset(), matchMedia('(orientation: portrait)').matches);
  if (gate) showGate($('#gate'), $('#start-main'), gate);
}
// Bars are fixed to the screen edges: iOS takes the status bar colour from the opaque top bar instead of
// blurring what is under it. The camera stage fills the space between, so it tracks their heights.
{
  const app = $('#app');
  const sync = () => {
    app.style.setProperty('--top-h', `${$('#topbar').offsetHeight}px`);
    app.style.setProperty('--bottom-h', `${$('#bottombar').offsetHeight}px`);
  };
  new ResizeObserver(sync).observe($('#topbar'));
  new ResizeObserver(sync).observe($('#bottombar'));
  sync();
}

void loadSession();
void loadInventory().then(() => {
  updateCounter();
  // Prices are daily: refresh entries older than a day, quietly in the background.
  refreshInventoryPrices().catch((e) => console.warn('price refresh failed', e));
});
onInventoryChange(updateCounter);
// Debug exports carry the setup (camera, resolution, settings, read regions) for remote tuning.
setExportContext(() => {
  const { deviceId: _d, ...s } = settings;
  return {
    settings: s,
    camera: { label: camera.label, width: camera.width, height: camera.height, zoom: camera.zoom, torch: camera.torchOn },
    calibration: calibration && {
      videoW: calibration.videoW,
      videoH: calibration.videoH,
      zoom: calibration.zoom,
      collectorRoi: calibration.collectorRoi,
      titleRoi: calibration.titleRoi,
      savedAt: calibration.savedAt,
    },
    screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio, standalone: matchMedia('(display-mode: standalone)').matches },
  };
});
void knownSetCodes();
initOcr((status, progress) => {
  ocrStatus = status === 'recognizing text' ? '' : progress !== undefined && progress < 1 ? `${status} ${Math.round(progress * 100)}%` : '';
  updateStatus();
}).then(
  () => {
    ocrStatus = '';
    updateStatus();
  },
  (e) => {
    ocrStatus = 'OCR failed to load';
    console.error(e);
    updateStatus();
  },
);
requestAnimationFrame(drawOverlay);
setInterval(pollQuality, 1000);
updateStatus();
