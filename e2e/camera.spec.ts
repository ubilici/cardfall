import { expect, test, type Page } from '@playwright/test';
import { corners, fakeCamera, mockScryfall, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('still-720.mjpeg') });

async function tapCentre(page: Page) {
  const b = (await page.locator('#stage').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

test('tapping the centre pauses automatic capture until tapped again', async ({ page }) => {
  await mockScryfall(page);
  await startScanning(page);
  await expect(page.locator('#status')).toHaveText(/Waiting for card|Settling|Motion/);
  await tapCentre(page);
  await expect(page.locator('#status')).toHaveText('Paused');
  await expect(page.locator('#pause-badge')).toBeVisible();
  // Opening and closing a panel does not end the pause.
  await page.click('#btn-settings');
  await page.click('.settings-panel .panel-head button');
  await expect(page.locator('#status')).toHaveText('Paused');
  await tapCentre(page);
  await expect(page.locator('#pause-badge')).toBeHidden();
  await expect(page.locator('#status')).not.toHaveText('Paused');
});

test('zoom in Settings moves the calibrated zone with the picture', async ({ page }) => {
  // Chromium's fake camera has no zoom: pretend it has (1–4×).
  await page.addInitScript(() => {
    let zoom = 1;
    const P = MediaStreamTrack.prototype;
    const caps = P.getCapabilities, sets = P.getSettings, apply = P.applyConstraints;
    P.getCapabilities = function () {
      return { ...caps.call(this), zoom: { min: 1, max: 4, step: 0.1 } } as MediaTrackCapabilities;
    };
    P.getSettings = function () {
      return { ...sets.call(this), zoom } as MediaTrackSettings;
    };
    P.applyConstraints = function (c?: MediaTrackConstraints) {
      const z = (c?.advanced?.[0] as { zoom?: number } | undefined)?.zoom;
      if (z !== undefined) {
        zoom = z;
        return Promise.resolve();
      }
      return apply.call(this, c).catch(() => undefined);
    };
  });
  await mockScryfall(page);
  await startScanning(page);
  await page.click('#btn-settings');
  await expect(page.locator('.cam-preview')).toBeVisible();
  await page.locator('.zoom-box input[type=range]').evaluate((el: HTMLInputElement) => {
    el.value = '2';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const cal = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!));
  expect(cal.zoom).toBe(2);
  corners().forEach((c, i) => {
    expect(cal.corners[i].x).toBeCloseTo(0.5 + (c.x - 0.5) * 2, 5);
    expect(cal.corners[i].y).toBeCloseTo(0.5 + (c.y - 0.5) * 2, 5);
  });
});

test('Best camera tries every back camera and keeps the best one', async ({ page }) => {
  // Two back cameras (and a front one that must be skipped), all served by the fake feed.
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    const opened: string[] = [];
    (window as unknown as { __opened: string[] }).__opened = opened;
    md.getUserMedia = (c?: MediaStreamConstraints) => {
      const v = c?.video;
      if (v && typeof v === 'object') {
        const id = (v.deviceId as { exact?: string } | undefined)?.exact;
        if (id) opened.push(id);
        const { deviceId: _d, ...rest } = v;
        c = { ...c, video: rest };
      }
      return gum(c);
    };
    md.enumerateDevices = async () =>
      [
        { kind: 'videoinput', label: 'Back Camera', deviceId: 'wide', groupId: 'g' },
        { kind: 'videoinput', label: 'Back Telephoto Camera', deviceId: 'tele', groupId: 'g' },
        { kind: 'videoinput', label: 'Front Camera', deviceId: 'front', groupId: 'g' },
      ] as MediaDeviceInfo[];
  });
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('.calibrate')).toBeVisible();
  await page.click('.calib-sheet button:has-text("Best camera")');
  await expect(page.locator('.calib-hint')).toContainText('Testing camera');
  await expect(page.locator('.toast')).toContainText('Best camera:', { timeout: 60_000 });
  await expect(page.locator('.calib-sheet button.save-btn')).toBeEnabled();
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened).toContain('wide');
  expect(opened).toContain('tele');
  expect(opened).not.toContain('front');
  await page.click('.calib-sheet button.save-btn');
  const deviceId = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.settings.v1')!).deviceId);
  expect(['wide', 'tele']).toContain(deviceId);
});
