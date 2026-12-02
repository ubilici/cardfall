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

/**
 * iOS 26 colours the status bar from the first fixed/sticky box under the top-centre point (4px down)
 * if it is ≥90% wide with an opaque background and no backdrop-filter; otherwise it blurs the top of
 * the page. This mirrors that rule so layout changes cannot bring the blur back unnoticed.
 */
async function topEdgeQualifies(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    let el = document.elementFromPoint(innerWidth / 2, 4) as HTMLElement | null;
    while (el && !['fixed', 'sticky'].includes(getComputedStyle(el).position)) el = el.parentElement;
    if (!el) return 'no fixed box at the top edge';
    const cs = getComputedStyle(el);
    if (el.getBoundingClientRect().width < innerWidth * 0.9) return `${el.id || el.className} is too narrow`;
    if (cs.backdropFilter && cs.backdropFilter !== 'none') return 'backdrop-filter on the top box';
    const m = cs.backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    const alpha = m.length === 4 ? m[3] : m.length === 3 ? 1 : 0;
    return alpha >= 0.75 ? 'ok' : `${el.id || el.className} background is not opaque (${cs.backgroundColor})`;
  });
}

test('the top edge gives iOS a solid status bar colour (no edge blur)', async ({ page }) => {
  await mockScryfall(page);
  await page.goto('/');
  expect(await topEdgeQualifies(page)).toBe('ok'); // start screen
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
  expect(await topEdgeQualifies(page)).toBe('ok'); // scanner with the top bar
  await page.click('#btn-settings');
  expect(await topEdgeQualifies(page)).toBe('ok'); // a full-screen panel
});
