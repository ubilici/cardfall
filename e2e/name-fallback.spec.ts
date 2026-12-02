import { expect, test } from '@playwright/test';
import { fakeCamera, inventory, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('old-720.mjpeg') });

test('no set code printed → title OCR → printing picker → chosen printing is added', async ({ page }) => {
  const prints = [
    scryCard(),
    scryCard({ id: '4ed00000-0000-4000-8000-000000000253', set: '4ed', set_name: 'Fourth Edition', collector_number: '253' }),
    scryCard({ id: 'lea00000-0000-4000-8000-000000000210', set: 'lea', set_name: 'Limited Edition Alpha', collector_number: '210' }),
  ];
  const calls = await mockScryfall(page, {
    '/cards/named': (url: URL) => (/llanowar/i.test(url.searchParams.get('fuzzy') ?? '') ? scryCard() : undefined),
    '/cards/search': { data: prints, has_more: false },
  });
  await startScanning(page);

  await expect(page.locator('.picker .sheet-title')).toContainText('Llanowar Elves');
  await expect(page.locator('.pick')).toHaveCount(3);
  await expect(page.locator('#status')).toHaveText(/Paused/); // no captures while choosing
  expect(calls.some((c) => /^GET \/cards\/named\?fuzzy=Llanowar[+ ]Elves/.test(c))).toBe(true);

  await page.click('.pick:nth-child(2)');
  await expect(page.locator('.review .card-meta')).toContainText('4ED #253');
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  expect((await inventory(page))[0].name).toBe('Llanowar Elves');
});
