import { expect, test, type Page } from '@playwright/test';
import { fakeCamera, mockScryfall, scryCard, startScanning } from './helpers';

test.use({ launchOptions: fakeCamera('dot-720.mjpeg') });

/** Counts synthesised audio nodes (sounds are Web Audio, so this is how we "hear" them). */
async function countAudio(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __osc: number; __noise: number };
    w.__osc = 0;
    w.__noise = 0;
    const o = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      w.__osc++;
      return o.call(this);
    };
    const b = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function () {
      w.__noise++;
      return b.call(this);
    };
  });
}

async function scanLog(page: Page): Promise<{ status: string; log: string[]; card?: { name: string } }[]> {
  return page.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('cardfall');
        r.onsuccess = () => {
          const g = r.result.transaction('session').objectStore('session').get('entries');
          g.onsuccess = () => res(g.result ?? []);
        };
      }),
  );
}

test('reads set code + number, plays sounds, adds to inventory; undo removes it', async ({ page }) => {
  await countAudio(page);
  const calls = await mockScryfall(page, { '/cards/dom/168': scryCard() });
  await startScanning(page);

  const review = page.locator('.review:not([hidden])');
  await expect(review.locator('.card-name')).toHaveText('Llanowar Elves');
  await expect(review.locator('.card-meta')).toContainText('DOM #168');
  await expect(review.locator('.badge.foil')).toHaveCount(0);
  await expect(review.locator('.price-lines')).toContainText('$0.25');
  expect(calls).toContain('GET /cards/dom/168');

  // shutter (noise) + coin clink (< $1: three strikes of four partials)
  const audio = await page.evaluate(() => {
    const w = window as unknown as { __osc: number; __noise: number };
    return { osc: w.__osc, noise: w.__noise };
  });
  expect(audio.noise).toBeGreaterThan(0);
  expect(audio.osc).toBeGreaterThanOrEqual(12);

  // review times out → card flies into the counter
  await expect(page.locator('#c-count')).toHaveText(/^1 card$/, { timeout: 15_000 });
  await expect(page.locator('#t-tcg')).toHaveText('$0.25');

  // Undo removes exactly the card that was just added.
  const before = parseInt((await page.locator('#c-count').textContent())!, 10);
  await page.click('#btn-undo');
  await expect(page.locator('#c-count')).toHaveText(`${before - 1} card${before - 1 === 1 ? '' : 's'}`);
});

test('an empty zone is logged but opens no review window', async ({ page }) => {
  await mockScryfall(page, { '/cards/dom/168': scryCard() });
  await startScanning(page);
  // The fake feed loops: card → empty table → card … Wait for an empty-zone capture.
  await expect
    .poll(async () => (await scanLog(page)).some((e) => e.status === 'failed' && e.log.some((l) => l.includes('empty zone'))), { timeout: 60_000 })
    .toBe(true);
  // Every review window that opened was for the real card.
  const log = await scanLog(page);
  expect(log.filter((e) => e.status === 'matched').every((e) => e.card?.name === 'Llanowar Elves')).toBe(true);
  await expect(page.locator('.review:not([hidden]) .missing-label')).toHaveCount(0);
});
