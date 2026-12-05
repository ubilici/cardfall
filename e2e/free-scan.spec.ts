import { expect, test } from '@playwright/test';
import { fakeCamera, mockScryfall, scryCard } from './helpers';

// Upside-down card, no calibration: Free scan has to find the card and its title side on its own.
test.use({ launchOptions: fakeCamera('still-upside-down-720.mjpeg') });

test('Free scan: tapping the picture finds the card, reads it and adds it — no calibration', async ({ page }) => {
  const calls = await mockScryfall(page, { '/cards/dom/168': scryCard() });
  await page.addInitScript(() => localStorage.setItem('cardfall.settings.v1', JSON.stringify({ scanMode: 'free' })));
  await page.goto('/');
  await page.click('#btn-start');
  await expect(page.locator('#start')).toBeHidden();

  // No calibration is asked for, the calibrate button is gone and the status says what to do.
  await expect(page.locator('.calibrate')).toBeHidden();
  await expect(page.locator('#btn-calibrate')).toBeHidden();
  await expect(page.locator('#status')).toHaveText(/Tap a card to scan/, { timeout: 30_000 });
  await page.waitForTimeout(500); // let the camera deliver frames

  await page.click('#stage', { position: { x: 120, y: 200 } });
  const review = page.locator('.review:not([hidden])');
  await expect(review.locator('.card-name')).toHaveText('Llanowar Elves', { timeout: 45_000 });
  await expect(review.locator('.card-meta')).toContainText('DOM #168');
  expect(calls).toContain('GET /cards/dom/168');
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
});

test('Free scan ↔ Card drop in Settings', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.click('#btn-start');
  // Card drop without a calibration opens the calibration screen.
  await expect(page.locator('.calibrate')).toBeVisible();
  await page.click('.calib-sheet button:has-text("Cancel")');
  await page.click('#btn-settings');
  const panel = page.locator('.settings-panel');
  await panel.locator('select').first().selectOption({ label: 'Free scan' });
  await expect(panel).toContainText('tap it on the screen');
  await panel.locator('.panel-head button:has-text("Close")').click();
  await expect(page.locator('#btn-calibrate')).toBeHidden();
  await expect(page.locator('#status')).toHaveText(/Tap a card to scan/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.settings.v1')!).scanMode);
  expect(saved).toBe('free');
});
