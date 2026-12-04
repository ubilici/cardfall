import { expect, test } from '@playwright/test';
import { fakeCamera, inventory, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('dot-720.mjpeg') });

// DOM #168 is (in this mock) another card than the title says: a misread number. The review asks
// before adding and offers the card the title names, found in the same set.
test('title disagrees with the set/number match → "Is this …?" before adding', async ({ page }) => {
  const right = scryCard({ id: 'dom00000-0000-4000-8000-000000000125', collector_number: '125' });
  const calls = await mockScryfall(page, {
    '/cards/dom/168': scryCard({ name: 'Fyndhorn Elder' }),
    '/cards/named': (url: URL) => (/llanowar/i.test(url.searchParams.get('fuzzy') ?? '') && url.searchParams.get('set') === 'dom' ? right : undefined),
  });
  await startScanning(page);

  const review = page.locator('.review:not([hidden])');
  const ask = review.locator('.name-ask');
  await expect(ask).toBeVisible({ timeout: 20_000 });
  await expect(ask).toContainText('Is this Fyndhorn Elder?');
  await expect(ask).toContainText('Llanowar Elves');
  await expect(page.locator('#status')).toHaveText(/Paused/);
  await page.waitForTimeout(2500); // waits for the answer
  await expect(ask).toBeVisible();
  expect(await inventory(page)).toHaveLength(0);
  expect(calls.some((c) => /^GET \/cards\/named\?fuzzy=Llanowar[+ ]Elves&set=dom/.test(c))).toBe(true);

  await ask.getByRole('button', { name: 'Llanowar Elves #125' }).click();
  await expect(review.locator('.card-meta')).toContainText('DOM #125');
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  const inv = await inventory(page);
  expect(inv).toHaveLength(1);
  expect(inv[0].name).toBe('Llanowar Elves');
});
