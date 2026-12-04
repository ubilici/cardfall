import { expect, test, type Page } from '@playwright/test';
import { corners, fakeCamera, mockScryfall, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('still-720.mjpeg') });

/** Anywhere on the camera picture, not just the centre. */
async function tapPicture(page: Page) {
  const b = (await page.locator('#stage').boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.2, b.y + b.height * 0.15);
}

test('tapping the camera picture pauses automatic capture until tapped again', async ({ page }) => {
  await mockScryfall(page);
  await startScanning(page);
  await expect(page.locator('#status')).toHaveText(/Waiting for card|Settling|Motion/);
  await tapPicture(page);
  await expect(page.locator('#status')).toHaveText('Paused');
  await expect(page.locator('#pause-badge.paused .bars')).toBeVisible();
  await expect(page.locator('#pause-badge')).not.toContainText(/\w/); // a sign, no text
  // Opening and closing a panel does not end the pause.
  await page.click('#btn-settings');
  await page.click('.settings-panel .panel-head button');
  await expect(page.locator('#status')).toHaveText('Paused');
  await tapPicture(page);
  await expect(page.locator('#status')).not.toHaveText('Paused');
  await expect(page.locator('#pause-badge')).toBeHidden(); // the play sign fades out
});

test('calibration: zoom starts at 1.0×, −/+ step by 0.1 and the corners follow; the button is lit meanwhile', async ({ page }) => {
  // Chromium's fake camera has no zoom: pretend it has (1–4×) and opens at 2× like a multi-lens phone camera.
  await page.addInitScript(() => {
    let zoom = 2;
    (window as unknown as { __zoom: () => number }).__zoom = () => zoom;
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
  await page.click('#btn-calibrate');
  await expect(page.locator('#btn-calibrate')).toHaveClass(/\bon\b/);
  await expect(page.locator('.calib-actions button')).toHaveText(['Cancel', 'Reset', 'Save']);
  await expect(page.locator('.calib-zoom .val')).toHaveText('1.0×');
  expect(await page.evaluate(() => (window as unknown as { __zoom: () => number }).__zoom())).toBe(1);
  await expect(page.locator('.calib-zoom button[aria-label="Zoom out"]')).toBeDisabled(); // already at the minimum
  for (let i = 0; i < 10; i++) await page.click('.calib-zoom button[aria-label="Zoom in"]');
  await expect(page.locator('.calib-zoom .val')).toHaveText('2.0×');
  await page.click('.calib-sheet button.save-btn');
  await expect(page.locator('#btn-calibrate')).not.toHaveClass(/\bon\b/);
  const cal = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!));
  expect(cal.zoom).toBe(2);
  corners().forEach((c, i) => {
    expect(cal.corners[i].x).toBeCloseTo(0.5 + (c.x - 0.5) * 2, 3);
    expect(cal.corners[i].y).toBeCloseTo(0.5 + (c.y - 0.5) * 2, 3);
  });
});

test('the camera picture is resized to fill the stage again after a resize', async ({ page }) => {
  await mockScryfall(page);
  await startScanning(page);
  const fit = () =>
    page.evaluate(() => {
      const v = document.getElementById('video') as HTMLVideoElement;
      const s = document.getElementById('stage')!;
      const k = Math.min(s.clientWidth / v.videoWidth, s.clientHeight / v.videoHeight);
      return Math.abs(v.getBoundingClientRect().width - v.videoWidth * k) < 1.5 && Math.abs(v.getBoundingClientRect().height - v.videoHeight * k) < 1.5;
    });
  await expect.poll(fit).toBe(true);
  await page.setViewportSize({ width: 360, height: 700 });
  await expect.poll(fit).toBe(true);
});
