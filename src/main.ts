import './style.css';
import { Camera, DEFAULT_ZOOM, FrameGrabber } from './camera';
import { MotionDetector, type MotionState } from './motion';
import { addCopy, allItems, findCopy, formatMoney, loadInventory, onInventoryChange, removeCopy, totals, type Site } from './inventory';
import { initOcr } from './ocr';
import { requestPersistence } from './backup';
import { refreshInventoryPrices } from './prices';
import { configureSound, playShutter, unlockAudio } from './sound';
import { averageFrames, CardGeometry, captureFrame, recognize, type Capture, type Recognition } from './recognize';
import { knownSetCodes } from './scryfall';
import { findCardQuad, geometryForCorners, pickTitleSide } from './cardFinder';
import type { Point } from './geometry';
import { addEntry, allEntries, entryFromRecognition, loadSession, removeEntry, setExportContext, updateEntry, type ScanEntry } from './session';
import { aspectMismatch, loadCalibration, loadSettings, priceSites, saveCalibration, type Calibration } from './store';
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
const settingsView = new SettingsView(settings, camera, onSettingsChange, () => closePanel(), () => openPanel(logView));
const inventoryView = new InventoryView(() => closePanel());
review.sites = inventoryView.sites = priceSites(settings);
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
  let cls: string = motion.state;
  if (freeMode()) {
    text = finding ? 'Finding card…' : 'Tap a card to scan';
    cls = finding ? 'settling' : 'idle';
  } else if (!calibration) {
    text = 'Not calibrated';
    cls = 'stopped';
  }
  if (processing || captureQueue.length) {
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
  const sites = priceSites(settings);
  for (const [site, el] of Object.entries(totalEls) as [Site, HTMLElement][]) el.hidden = !sites.includes(site);
  for (const t of totals(items, sites)) {
    const el = totalEls[t.site];
    const prefix = t.site === 'cardkingdom' ? 'CK ' : '';
    tickNumber(el, shownTotals[t.site], t.total, (v) => prefix + formatMoney(v, t.currency));
    shownTotals[t.site] = t.total;
  }
}

// ---- geometry -------------------------------------------------------------------------

function rebuildGeometry() {
  geom = null;
  if (freeMode() || !calibration || !camera.width) return;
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
  const cap = captureFrame(video, grabber, geom);
  cap.ready = averageFrames(cap, video, grabber).then(() => {});
  captureQueue.push(cap);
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
        daily: res.daily,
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

// ---- tap the camera picture: pause / resume automatic capture ---------------------------

let userPaused = false;
const pauseBadge = $('#pause-badge');
function setUserPaused(on: boolean, animate = true) {
  if (on === userPaused) return;
  userPaused = on;
  // Big, faint pause sign while paused; a play sign flashes and fades on resume.
  pauseBadge.className = on ? 'paused' : animate ? 'resumed' : '';
  if (on) motion.pause();
  else if (!panelOpen && !review.isOpen) motion.resume();
  updateStatus();
}
pauseBadge.addEventListener('animationend', () => pauseBadge.classList.remove('resumed'));
stage.addEventListener('click', () => {
  if (panelOpen || review.isOpen || !$('#start').hidden) return;
  if (freeMode()) return void freeScan();
  if (!geom) return;
  setUserPaused(!userPaused);
});

// ---- Free scan: tap a card on screen → find it → read it ---------------------------------

const freeMode = () => settings.scanMode === 'free';
let finding = false;
/** The card outline found by the last tap (video px), shown briefly over the picture. */
let found: { quad: Point[]; until: number } | null = null;

async function freeScan() {
  if (finding || !camera.width) return;
  finding = true;
  updateStatus();
  try {
    const frame = grabber.grab(video);
    const quad = findCardQuad(frame);
    if (!quad) {
      toast('No card found — hold the phone over one card (whole card in view) and tap it.', 3000);
      return;
    }
    const side = await pickTitleSide(grabber, quad, camera.width, camera.height);
    const g = geometryForCorners(side.quad, camera.width, camera.height);
    if (!g) {
      toast('Card shape not clear — tap again.', 2500);
      return;
    }
    found = { quad: side.quad, until: performance.now() + 1200 };
    shutter();
    playShutter();
    // The frame grabbed for the search is the capture (the card may move once the phone does).
    const cap = captureFrame(video, grabber, g);
    captureQueue.push(cap);
    void processQueue();
  } finally {
    finding = false;
    updateStatus();
  }
}

/** Switches between Card drop and Free scan (settings). */
function applyScanMode() {
  const free = freeMode();
  calibrateBtn.hidden = free;
  if (free) {
    motion.stop();
    geom = null;
    qualityEl.replaceChildren();
    setUserPaused(false, false);
  } else {
    rebuildGeometry();
    if (!calibration && camera.width) openCalibration();
    else startMotion(true);
  }
  updateStatus();
}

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
  meterEl.style.width = `${freeMode() ? 0 : Math.min(100, motion.level * 1000)}%`;
  if (found && performance.now() < found.until) strokePoly(ctx, found.quad.map((p) => mapper.toLocal(p)), '#3ddc97', 3);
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

const calibrateBtn = $('#btn-calibrate');
function openCalibration() {
  closePanel();
  panelOpen = true;
  calibrateBtn.classList.add('on'); // lit like the torch while adjusting
  motion.pause();
  calibView.show(calibration);
}

calibView.onSave = (cal) => {
  calibration = cal;
  calibrateBtn.classList.remove('on');
  setUserPaused(false, false);
  saveCalibration(cal);
  panelOpen = false;
  rebuildGeometry();
  startMotion(true);
  toast('Calibration saved');
};
calibView.onCancel = () => {
  panelOpen = false;
  calibrateBtn.classList.remove('on');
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
    layoutVideo(true);
  } catch (e) {
    console.warn('camera revive failed', e);
  } finally {
    reviving = false;
  }
}

let lastMode = settings.scanMode;
async function onSettingsChange(s: typeof settings, cameraChanged: boolean) {
  if (s.scanMode !== lastMode) {
    lastMode = s.scanMode;
    applyScanMode();
  }
  motion.sensitivity = s.sensitivity;
  motion.stableMs = s.stableMs;
  review.showDebug = s.advanced && s.showDebug;
  calibView.advanced = s.advanced;
  if (!s.advanced) qualityEl.replaceChildren();
  configureSound({ enabled: s.sound, volume: s.volume });
  review.sites = inventoryView.sites = priceSites(s);
  updateCounter();
  if (cameraChanged) {
    await startCamera();
    settingsView.show();
  }
}

calibrateBtn.onclick = openCalibration;
counterEl.onclick = () => openPanel(inventoryView);
$('#btn-settings').onclick = () => openPanel(settingsView);
$('#btn-scan').onclick = () => {
  if (freeMode()) return void freeScan();
  if (!geom) return openCalibration();
  motion.forceCapture();
};
torchBtn.onclick = async () => {
  await camera.setTorch(!camera.torchOn).catch(() => toast('Torch not available'));
  torchBtn.classList.toggle('on', camera.torchOn);
};

// ---- camera picture size -----------------------------------------------------------------

/**
 * Sizes the video to the contain-fit box of the stage explicitly. iOS sometimes drew the picture at a
 * stale, smaller size after the app returned from the background while the overlay used the full
 * stage, so the zone no longer lined up. `nudge` changes the size for one frame to force a repaint.
 */
let videoDims = '';
function layoutVideo(nudge = false) {
  const vw = video.videoWidth,
    vh = video.videoHeight,
    sw = stage.clientWidth,
    sh = stage.clientHeight;
  if (!vw || !vh || !sw || !sh) return;
  const s = Math.min(sw / vw, sh / vh);
  const w = vw * s,
    h = vh * s;
  Object.assign(video.style, { width: `${w + (nudge ? 1 : 0)}px`, height: `${h}px`, left: `${(sw - w) / 2}px`, top: `${(sh - h) / 2}px` });
  if (nudge) requestAnimationFrame(() => layoutVideo());
  // The stream came back with another resolution: rebuild the zone for it.
  const dims = `${vw}x${vh}`;
  if (videoDims && dims !== videoDims && calibration) rebuildGeometry();
  videoDims = dims;
}
video.addEventListener('resize', () => layoutVideo());
video.addEventListener('loadedmetadata', () => layoutVideo());
new ResizeObserver(() => layoutVideo()).observe(stage);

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
    void ensureCameraLive().then(() => layoutVideo(true));
  }
});
// Safety net: if the video stalls while scanning (no panel open), revive it.
setInterval(() => {
  if (!panelOpen && document.visibilityState === 'visible' && camera.stream && video.paused) void ensureCameraLive();
  layoutVideo();
}, 2000);

async function startCamera() {
  motion.stop();
  await camera.start(settings);
  torchBtn.hidden = !camera.caps.torch;
  layoutVideo();
  // The calibrated zoom, else 1.0× (browsers may open a multi-lens camera at another zoom).
  if (camera.caps.zoom) await camera.setZoom(camera.clampZoom(calibration?.zoom ?? DEFAULT_ZOOM)).catch(() => undefined);
  rebuildGeometry();
  if (freeMode()) applyScanMode();
  else if (!calibration) openCalibration();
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
calibrateBtn.hidden = freeMode();
requestAnimationFrame(drawOverlay);
setInterval(pollQuality, 1000);
updateStatus();
