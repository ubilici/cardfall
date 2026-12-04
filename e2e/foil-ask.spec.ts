import { expect, test } from '@playwright/test';
import { fakeCamera, inventory, mockScryfall, scryCard, startScanning } from './helpers';

// No glyph between set code and language: ★ vs • can't be told, so the review asks.
test.use({ launchOptions: fakeCamera('nosep-720.mjpeg') });

test('an unclear separator asks "Foil?" and waits for the answer', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard({ usd: '2.00' }) });
  await startScanning(page);

  const review = page.locator('.review:not([hidden])');
  const ask = review.locator('.foil-ask');
  await expect(ask).toBeVisible({ timeout: 20_000 });
  await expect(ask).toContainText('Foil?');
  await expect(page.locator('#status')).toHaveText(/Paused/); // no captures while asking
  // The review does not close by itself while the question is open.
  await page.waitForTimeout(2500);
  await expect(ask).toBeVisible();
  expect(await inventory(page)).toHaveLength(0);

  await ask.getByRole('button', { name: 'Foil', exact: true }).click();
  await expect(review.locator('.badge.foil')).toHaveText('FOIL');
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  const inv = await inventory(page);
  expect(inv).toHaveLength(1);
  expect(inv[0].finish).toBe('foil');
});
