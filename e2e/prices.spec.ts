import { expect, test } from '@playwright/test';
import { ELVES_ID, fakeCamera, item, mockPrices, mockScryfall, openWithoutCamera, scryCard, seedInventory, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('dot-720.mjpeg'), serviceWorkers: 'block' });

const CM_URL = 'https://www.cardmarket.com/en/Magic/Products/Singles/Dominaria/Llanowar-Elves';
const TCG_URL = 'https://www.tcgplayer.com/product/164166';

/** 90 days of a price in cents, rising from `start` by `step` a day. */
const days = (start: number, step: number) => Array.from({ length: 90 }, (_, i) => start + step * i);

test('review shows store marks with Go links; Card Kingdom buylist stays in the inventory', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard({ purchase_uris: { cardmarket: CM_URL, tcgplayer: TCG_URL } }) });
  await mockPrices(
    page,
    { [ELVES_ID]: { c: [0.15, 0.9], t: [0.27], k: [0.35, 1.79], b: [0.05], t7: [0.2], u: ['abc123', 'def456'] } },
    { [ELVES_ID]: { t: [days(10, 0.2)], c: [days(8, 0)] } },
  );
  await startScanning(page);

  const lines = page.locator('.review:not([hidden]) .price-line');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0).locator('.site-mark')).toHaveText('CM');
  // The daily extract wins over Scryfall (0.12 € / $0.25), so the review matches the inventory and the history.
  await expect(lines.nth(0)).toContainText('0.15 €');
  await expect(lines.nth(1)).toContainText('$0.27');
  await expect(lines.nth(0).locator('a.go')).toHaveAttribute('href', CM_URL);
  await expect(lines.nth(1).locator('a.go')).toHaveAttribute('href', TCG_URL);
  await expect(lines.nth(2)).toContainText('$0.35');
  await expect(lines.nth(2).locator('a.go')).toHaveAttribute('href', 'https://mtgjson.com/links/abc123');
  await expect(page.locator('.review:not([hidden])')).not.toContainText('buys');

  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  await expect(page.locator('#t-ck')).toHaveText('CK $0.35');
  await page.click('#counter');
  await expect(page.locator('.inv-values .buylist')).toContainText('$0.05');

  // Card sheet: price lines, the buylist, and the history chart (TCGplayer, 30 days by default).
  await page.click('.inv-row');
  await expect(page.locator('.inv-card .price-line.cardkingdom a.go')).toHaveAttribute('href', 'https://mtgjson.com/links/abc123');
  await expect(page.locator('.buylist-line')).toContainText('$0.05');
  await expect(page.locator('.inv-card .price-line.cardmarket')).toContainText('0.15 €');
  await expect(page.locator('.history .segmented.sites button.on')).toHaveText('TCGplayer');
  await expect(page.locator('.hist-hero b')).toHaveText('$0.28');
  await expect(page.locator('.hist-hero .chg.up')).toContainText('▲ $0.06');
  await expect(page.locator('.price-chart .line')).toHaveCount(1);
  // Card Kingdom has no history here: its tab is disabled.
  await expect(page.locator('.history .segmented.sites button', { hasText: 'Card Kingdom' })).toBeDisabled();
  await page.click('.history .segmented.sites button:has-text("Cardmarket")');
  await expect(page.locator('.hist-hero b')).toHaveText('0.08 €');
  await expect(page.locator('.hist-hero .chg.flat')).toHaveText('no change');
  await page.click('.history .ranges button:has-text("7 days")');
  await expect(page.locator('.history-body')).toContainText('last 7 days');

  // Touch / hover reads the price of a day.
  await page.click('.history .segmented.sites button:has-text("TCGplayer")');
  const chart = page.locator('.price-chart');
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await expect(chart.locator('.hover')).toHaveAttribute('visibility', 'visible');
  await expect(chart.locator('.tip-price')).toHaveText(/^\$0\.2\d$/);
});

test('movers and the 7-day collection change use TCGplayer', async ({ page }) => {
  await mockScryfall(page);
  await mockPrices(page, {});
  await openWithoutCamera(page);
  const links = { cardmarket: 'https://cm.example/x', tcgplayer: 'https://tcg.example/x' };
  await seedInventory(page, [
    item(1, 'Riser', ['keep'], { prices: { cardmarket: 9, tcgplayer: 12, cardkingdom: 13 }, tcg7: 10, links, releasedAt: '2020-01-01' }),
    item(2, 'Small riser', ['keep', 'keep'], { prices: { cardmarket: 0.2, tcgplayer: 0.3, cardkingdom: 0.4 }, tcg7: 0.2, links, releasedAt: '2020-01-01' }),
    item(3, 'Faller', ['sale'], { prices: { cardmarket: 4, tcgplayer: 5, cardkingdom: 6 }, tcg7: 6.5, links, releasedAt: '2020-01-01' }),
    item(4, 'No history', ['keep'], { links, releasedAt: '2020-01-01' }),
  ]);
  await page.reload();
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
  await page.click('#counter');

  // 12 + 2×0.3 + 5 = $17.60 now; 10 + 2×0.2 + 6.5 = $16.90 a week ago.
  await expect(page.locator('.inv-week')).toContainText('▲ $0.70 (+4.1%)');
  await page.click('.movers-link');
  const rows = page.locator('.movers .inv-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Riser');
  await expect(rows.nth(0)).toContainText('▲ $2.00');
  await expect(rows.nth(1)).toContainText('Small riser');
  await page.click('.movers .segmented button:has-text("Down")');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('▼ $1.50');
  await expect(rows.nth(0)).toContainText('−23.1%');
});
