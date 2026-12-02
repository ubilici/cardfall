import { expect, test } from '@playwright/test';
import { corners, fakeCamera, mockScryfall } from './helpers';

test.use({ launchOptions: fakeCamera('still-upside-down-720.mjpeg') });

test('Auto picks the title side by reading the collector line (card upside down)', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('.calibrate')).toBeVisible();
  await page.waitForTimeout(500);
  await page.click('.calib-bar button:has-text("Auto")');
  await expect(page.locator('.calib-sheet button.save-btn')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('.calib-bar button:has-text("Auto")')).toBeEnabled({ timeout: 30_000 });
  await page.click('.calib-sheet button.save-btn');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!).corners as { x: number; y: number }[]);
  // The card's top-left (title side) is at the bottom-right of the picture here.
  const truth = corners('-upside-down');
  expect(truth[0].y).toBeGreaterThan(truth[2].y);
  saved.forEach((c, i) => {
    expect(Math.abs(c.x - truth[i].x), `corner ${i} x`).toBeLessThan(0.015);
    expect(Math.abs(c.y - truth[i].y), `corner ${i} y`).toBeLessThan(0.015);
  });
});
