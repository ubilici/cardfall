import { expect, test } from '@playwright/test';
import { fakeCamera, inventory, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('star-1080.mjpeg') });

test('a ★ separator is read as foil; > $10 plays the jackpot with sparkles', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard({ usd: '25.00' }) });
  await startScanning(page);

  const review = page.locator('.review:not([hidden])');
  await expect(review.locator('.badge.foil')).toHaveText('FOIL');
  await expect(review.locator('.card-img.is-foil')).toHaveCount(1);
  await expect(page.locator('.sparkle').first()).toBeAttached();

  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  const inv = await inventory(page);
  expect(inv).toHaveLength(1);
  expect(inv[0].finish).toBe('foil');
});
