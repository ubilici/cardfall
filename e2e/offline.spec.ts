import { expect, test } from '@playwright/test';
import { mockScryfall } from './helpers';

test('installed app opens and starts OCR offline (service worker)', async ({ page, context }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Second load is controlled by the SW: page, assets and OCR files go into its caches.
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.locator('#status')).not.toHaveText(/loading|initializ/i, { timeout: 60_000 });
  await expect
    .poll(async () => page.evaluate(async () => (await caches.keys()).includes('cardfall-ocr-v1') && (await (await caches.open('cardfall-ocr-v1')).keys()).length >= 3))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#btn-start')).toBeVisible();
  await expect(page.locator('#status')).toHaveText(/Not calibrated/, { timeout: 60_000 });
  await expect(page.locator('#status')).not.toHaveText(/OCR failed/);
  await context.setOffline(false);
});
