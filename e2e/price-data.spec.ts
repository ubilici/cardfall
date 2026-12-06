import { expect, test } from '@playwright/test';
import { item, mockPrices, mockScryfall, openWithoutCamera, seedInventory } from './helpers';

// Price requests must reach the mocks, not the service worker.
test.use({ serviceWorkers: 'block' });

test('Advanced → Price data shows the MTGJSON date; Update now loads a newer extract and re-prices', async ({ page }) => {
  await mockScryfall(page);
  const id = '00000001-0000-4000-8000-000000000000';
  await mockPrices(page, { [id]: { c: [0.15], t: [0.27], k: [0.35] } }, {}, '2026-12-05');
  await page.addInitScript(() => localStorage.setItem('cardfall.settings.v1', JSON.stringify({ advanced: true })));
  await openWithoutCamera(page);
  const links = { cardmarket: 'https://cm.example/x', tcgplayer: 'https://tcg.example/x' };
  await seedInventory(page, [item(1, 'Riser', ['keep'], { prices: { cardmarket: 1, tcgplayer: 1, cardkingdom: 1 }, links, releasedAt: '2020-01-01' })]);
  await page.reload();
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
  await page.click('#btn-settings');
  const panel = page.locator('.settings-panel');
  await expect(panel.locator('.price-data')).toContainText('Dec 5, 2026');
  await expect(panel.locator('.sound-grid .sound-tile')).toHaveCount(4);
  await expect(panel.locator('.credit img.mox')).toBeVisible();

  // The next day's extract is published while the app is open.
  await page.unroute('**/prices/v2/**');
  await mockPrices(page, { [id]: { c: [0.2], t: [0.3], k: [0.4] } }, {}, '2026-12-06');
  await panel.locator('button:has-text("Update now")').click();
  await expect(panel.locator('.price-data')).toContainText('Dec 6, 2026');
  await expect(panel.locator('button:has-text("Updated 1 printing · prices of Dec 6, 2026")')).toBeVisible();
});
