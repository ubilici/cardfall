import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { item, mockScryfall, openWithoutCamera, seedInventory } from './helpers';

const items = [
  item(1, 'Llanowar Elves', ['keep', 'keep', 'sale'], { prices: { cardmarket: 0.12, tcgplayer: 0.25, cardkingdom: 0.35 } }),
  item(2, 'Ragavan, Nimble Pilferer', ['sale'], { finish: 'foil', key: '00000002-0000-4000-8000-000000000000|foil|NM', prices: { cardmarket: 48.5, tcgplayer: 61.2, cardkingdom: 69.99 } }),
  item(3, 'Counterspell', ['deck', 'keep'], { prices: { cardmarket: 0.8, tcgplayer: 1.1, cardkingdom: 1.49 } }),
];

test.beforeEach(async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await seedInventory(page, items);
  await page.reload();
  await openWithoutCamera(page);
  await page.click('#counter');
});

test('totals per site, status tabs and top 10', async ({ page }) => {
  await expect(page.locator('.inv-count')).toHaveText('6 cards');
  await expect(page.locator('.inv-values')).toContainText('$64.15'); // TCGplayer: 0.25×3 + 61.20 + 1.10×2
  await expect(page.locator('.inv-values')).toContainText('50.46 €'); // Cardmarket: 0.12×3 + 48.50 + 0.80×2
  await expect(page.locator('.inv-tabs')).toContainText('For sale2');

  await page.click('.inv-tabs button:has-text("For sale")');
  await expect(page.locator('.inv-count')).toHaveText('2 cards');
  await expect(page.locator('.inv-row')).toHaveCount(2);

  await page.click('.top-link');
  await expect(page.locator('.top-list li').first()).toContainText('Ragavan');
});

test('card sheet: status, asking price and for-sale CSV', async ({ page }) => {
  await page.click('.inv-row:has-text("Counterspell")');
  await page.locator('.copy-row').first().locator('button:has-text("For sale")').click();
  await page.fill('.ask input', '1.5');
  await page.press('.ask input', 'Enter');
  await page.click('.inv-card .inv-card-head .icon.plain');
  await expect(page.locator('.inv-tabs')).toContainText('For sale3');

  await page.click('.inv-head button:last-child');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Export for-sale list (CSV)')]);
  const csv = readFileSync((await dl.path())!, 'utf8');
  expect(csv).toContain('1,Counterspell,DOM,Dominaria,3,nonfoil,NM,1.50,EUR');
  expect(csv.trim().split('\r\n')).toHaveLength(4); // header + Elves + Ragavan + Counterspell
});

test('the app does not allow text selection outside inputs', async ({ page }) => {
  expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe('none');
  expect(await page.locator('.inv-search').evaluate((e) => getComputedStyle(e).userSelect)).not.toBe('none');
});

test('sort by price, name or release date, remembered across visits', async ({ page }) => {
  const names = () => page.locator('.inv-row .inv-name').allTextContents();
  await page.selectOption('.inv-sort', 'price-desc');
  expect(await names()).toEqual(['Ragavan, Nimble Pilferer', 'Counterspell', 'Llanowar Elves']);
  await page.selectOption('.inv-sort', 'price-asc');
  expect(await names()).toEqual(['Llanowar Elves', 'Counterspell', 'Ragavan, Nimble Pilferer']);
  await page.reload();
  await openWithoutCamera(page);
  await page.click('#counter');
  await expect(page.locator('.inv-sort')).toHaveValue('price-asc');
  await page.selectOption('.inv-sort', 'name');
  expect(await names()).toEqual(['Counterspell', 'Llanowar Elves', 'Ragavan, Nimble Pilferer']);
});
