import { expect, test } from '@playwright/test';
import { mockScryfall } from './helpers';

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

  await panel.locator('input.switch').check();
  await expect(panel.locator('label.field', { hasText: 'Resolution' })).toBeVisible();
  await expect(panel.locator('label.field', { hasText: 'Sensitivity' })).toBeVisible();
  await expect(panel.getByText('Show OCR debug info in the review window')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cardfall.settings.v1')!).advanced)).toBe(true);

  await panel.getByRole('button', { name: 'Open scan log' }).click();
  await expect(page.locator('.log-panel')).toBeVisible();
  await expect(panel).toBeHidden();
});
