import { expect, test } from '@playwright/test';
import { ELVES_ID, fakeCamera, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('dot-720.mjpeg'), serviceWorkers: 'block' });

test('Card Kingdom retail + buylist show in review, summary and card sheet', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard() });
  // Daily MTGJSON extract: [retail normal, foil, etched, buylist normal, …]
  await page.route('**/prices/ck/meta.json', (r) => r.fulfill({ json: { date: new Date().toISOString().slice(0, 10), count: 1 } }));
  await page.route('**/prices/ck/*.json*', (r) =>
    r.request().url().includes('meta.json') ? r.fallback() : r.fulfill({ json: { [ELVES_ID]: [0.35, 1.79, null, 0.05] } }),
  );
  await startScanning(page);

  const ck = page.locator('.review:not([hidden]) .prices > div').nth(2);
  await expect(ck).toContainText('$0.35');
  await expect(ck).toContainText('buys $0.05');

  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  await expect(page.locator('#t-ck')).toHaveText('CK $0.35');
  await page.click('#counter');
  await expect(page.locator('.inv-values .buylist')).toContainText('$0.05');
  await page.click('.inv-row');
  await expect(page.locator('.inv-card-prices')).toContainText('buys $0.05');
});
