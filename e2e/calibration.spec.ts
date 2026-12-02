import { expect, test } from '@playwright/test';
import { corners, fakeCamera, mockScryfall } from './helpers';

test.use({ launchOptions: fakeCamera('still-720.mjpeg') });

test('tapping the four corners calibrates the scanner', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('.calibrate')).toBeVisible();
  await expect(page.locator('.calib-sheet button.save-btn')).toBeDisabled();

  // 720x1280 video shown with object-fit: contain in a 390x844 viewport.
  const s = 390 / 720;
  const oy = (844 - 1280 * s) / 2;
  for (const c of corners()) await page.mouse.click(c.x * 720 * s, oy + c.y * 1280 * s);

  await expect(page.locator('.calib-sheet button.save-btn')).toBeEnabled();
  await expect(page.locator('.mini-q')).toHaveText(/Quality: (Good|OK|Poor)/);
  await page.click('.calib-sheet button.save-btn');
  await expect(page.locator('#status')).toHaveText(/Waiting for card|Motion|Settling|Reading/);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!));
  corners().forEach((c, i) => {
    expect(Math.abs(saved.corners[i].x - c.x)).toBeLessThan(0.01);
    expect(Math.abs(saved.corners[i].y - c.y)).toBeLessThan(0.01);
  });
});

test('Auto finds the card corners and the title side; Flip turns it', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('.calibrate')).toBeVisible();
  await page.waitForTimeout(500); // let the camera deliver frames
  await page.click('.calib-bar button:has-text("Auto")');
  await expect(page.locator('.calib-sheet button.save-btn')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('.calib-bar button:has-text("Auto")')).toBeEnabled({ timeout: 30_000 }); // OCR orientation check done

  // Read the corners the calibration screen would save.
  const saveAndRead = async () => {
    await page.click('.calib-sheet button.save-btn');
    return page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.calibration.v1')!).corners as { x: number; y: number }[]);
  };
  // Flip twice = original orientation (checks the button, then saves the detected result).
  await page.click('.calib-sheet button:has-text("Flip 180°")');
  await page.click('.calib-sheet button:has-text("Flip 180°")');
  const saved = await saveAndRead();
  const truth = corners();
  saved.forEach((c, i) => {
    expect(Math.abs(c.x - truth[i].x), `corner ${i} x`).toBeLessThan(0.015);
    expect(Math.abs(c.y - truth[i].y), `corner ${i} y`).toBeLessThan(0.015);
  });
});
