import { expect, test } from '@playwright/test';
import { item, mockScryfall, openWithoutCamera, seedInventory } from './helpers';

test('scan log and tuning settings live behind the Advanced switch', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
  await expect(page.locator('#btn-log')).toHaveCount(0); // no log button in the top bar

  await page.click('#btn-settings');
  const panel = page.locator('.settings-panel');
  await expect(panel.getByText('Sound', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Open scan log' })).toHaveCount(0);
  await expect(panel.locator('label.field', { hasText: 'Resolution' })).toHaveCount(0);
  await expect(panel.getByText('Show OCR debug info in the review window')).toHaveCount(0);

  await panel.locator('label.switch-row', { hasText: 'Advanced' }).locator('input').check();
  await expect(panel.locator('label.field', { hasText: 'Resolution' })).toBeVisible();
  await expect(panel.locator('label.field', { hasText: 'Sensitivity' })).toBeVisible();
  await expect(panel.getByText('Show OCR debug info in the review window')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.settings.v1')!).advanced)).toBe(true);

  await panel.getByRole('button', { name: 'Open scan log' }).click();
  await expect(page.locator('.log-panel')).toBeVisible();
  await expect(panel).toBeHidden();
});

test('Price sources: a store switched off leaves the counter, the inventory and the card sheet', async ({ page }) => {
  await mockScryfall(page);
  await openWithoutCamera(page);
  await seedInventory(page, [item(1, 'Llanowar Elves', ['keep', 'sale'])]); // CM 1 €, TCG $2, CK $3
  await page.reload();
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
  await expect(page.locator('#t-ck')).toHaveText('CK $6.00');

  await page.click('#btn-settings');
  const panel = page.locator('.settings-panel');
  const sw = (site: string) => panel.locator(`input[data-site="${site}"]`);
  await sw('cardkingdom').uncheck();
  await sw('tcgplayer').uncheck();
  // Cardmarket is the last store on: it cannot be switched off.
  await expect(sw('cardmarket')).toBeChecked();
  await expect(sw('cardmarket')).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.settings.v1')!).sites)).toEqual(['cardmarket']);
  await expect(page.locator('#t-ck')).toBeHidden();
  await expect(page.locator('#t-tcg')).toBeHidden();
  await expect(page.locator('#t-cm')).toBeVisible();

  await panel.getByRole('button', { name: 'Close' }).click();
  await page.click('#counter');
  const values = page.locator('.inv-values');
  await expect(values).toContainText('2.00 €');
  await expect(values).not.toContainText('TCGplayer');
  await expect(values).not.toContainText('Card Kingdom');
  await expect(page.locator('.inv-row .inv-price')).toHaveText('1.00 €'); // headline: Cardmarket
  await expect(page.locator('.movers-link')).toHaveCount(0);

  await page.locator('.inv-row').first().click();
  await expect(page.locator('.price-line.cardmarket')).toBeVisible();
  await expect(page.locator('.price-line.tcgplayer')).toHaveCount(0);
  await expect(page.locator('.price-line.cardkingdom')).toHaveCount(0);
});
