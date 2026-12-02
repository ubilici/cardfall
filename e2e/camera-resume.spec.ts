import { expect, test } from '@playwright/test';
import { fakeCamera, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('dot-720.mjpeg'), serviceWorkers: 'block' });

test('scanning resumes after the inventory was open (video paused by the browser meanwhile)', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard() });
  await startScanning(page);
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 20_000 });

  await page.click('#counter');
  await expect(page.locator('.inv-panel')).toBeVisible();
  // Mobile browsers pause a covered video to save power; simulate that.
  await page.evaluate(() => (document.getElementById('video') as HTMLVideoElement).pause());
  await page.waitForTimeout(500);
  await page.click('.inv-head button:first-child');

  await expect.poll(() => page.evaluate(() => !(document.getElementById('video') as HTMLVideoElement).paused)).toBe(true);
  // The next card drop is still picked up.
  await expect(page.locator('#c-count')).toHaveText(/^2 cards$/, { timeout: 30_000 });
});
