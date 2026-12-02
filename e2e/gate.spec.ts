import { expect, test } from '@playwright/test';
import { mockScryfall } from './helpers';

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

test.describe('desktop', () => {
  test.use({ userAgent: DESKTOP, viewport: { width: 1280, height: 800 } });
  test('says it is a phone app, shows a QR code, and can be skipped for good', async ({ page }) => {
    await mockScryfall(page);
    await page.goto('/');
    await expect(page.locator('#gate')).toContainText('phone app');
    await expect(page.locator('.gate-qr svg')).toBeVisible();
    await expect(page.locator('#btn-start')).toBeHidden();
    await page.getByText('Continue on this computer anyway').click();
    await expect(page.locator('#btn-start')).toBeVisible();
    await page.reload();
    await expect(page.locator('#btn-start')).toBeVisible();
  });
});

test.describe('iPhone Safari', () => {
  test.use({ userAgent: IPHONE, hasTouch: true });
  test('suggests adding to the Home Screen first', async ({ page }) => {
    await mockScryfall(page);
    await page.goto('/');
    await expect(page.locator('#gate')).toContainText('Add to Home Screen');
    await expect(page.locator('#btn-start')).toBeHidden();
    await page.getByText('Continue in the browser').click();
    await expect(page.locator('#btn-start')).toBeVisible();
  });
});
