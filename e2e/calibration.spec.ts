import { expect, test } from '@playwright/test';
import { corners, fakeCamera, mockScryfall } from './helpers';

test.use({ launchOptions: fakeCamera('still-720.mjpeg') });

test('tapping the four corners calibrates the scanner', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('.calibrate')).toBeVisible();
  await expect(page.locator('.calib-sheet button.primary')).toBeDisabled();

  // 720x1280 video shown with object-fit: contain in a 390x844 viewport.
  const s = 390 / 720;
  const oy = (844 - 1280 * s) / 2;
  for (const c of corners()) await page.mouse.click(c.x * 720 * s, oy + c.y * 1280 * s);

  await expect(page.locator('.calib-sheet button.primary')).toBeEnabled();
  await expect(page.locator('.mini-q')).toHaveText(/Quality: (Good|OK|Poor)/);
  await page.click('.calib-sheet button.primary');
  await expect(page.locator('#status')).toHaveText(/Waiting for card|Motion|Settling|Reading/);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!));
  corners().forEach((c, i) => {
    expect(Math.abs(saved.corners[i].x - c.x)).toBeLessThan(0.01);
    expect(Math.abs(saved.corners[i].y - c.y)).toBeLessThan(0.01);
  });
});
