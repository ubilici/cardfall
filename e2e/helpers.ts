import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from './scene';

/** Chromium flags that feed a synthetic MJPEG into getUserMedia. */
export function fakeCamera(feed: string) {
  return {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${join(CACHE, feed)}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  };
}

/** True card corners (TL, TR, BR, BL in card terms) as fractions of the frame. */
export const corners = (tag = '') => JSON.parse(readFileSync(join(CACHE, `corners${tag}.json`), 'utf8')) as { x: number; y: number }[];

export const ELVES_ID = 'd0d0d0d0-0000-4000-8000-000000000168';

export function scryCard(o: Partial<Record<string, unknown>> & { usd?: string } = {}) {
  const img = 'https://cards.scryfall.io/normal/front/test.jpg';
  const { usd = '0.25', ...rest } = o;
  return {
    object: 'card',
    id: ELVES_ID,
    name: 'Llanowar Elves',
    lang: 'en',
    set: 'dom',
    set_name: 'Dominaria',
    collector_number: '168',
    rarity: 'common',
    colors: ['G'],
    type_line: 'Creature — Elf Druid',
    finishes: ['nonfoil', 'foil'],
    prices: { usd, usd_foil: usd, usd_etched: null, eur: '0.12', eur_foil: '0.90' },
    image_uris: { small: img, normal: img, large: img, png: img, art_crop: img, border_crop: img },
    released_at: '2018-04-27',
    scryfall_uri: '',
    ...rest,
  };
}

type Handler = (url: URL, body: unknown) => unknown | undefined;

/**
 * Mocks Scryfall (unreachable from CI sandboxes and rate limited anyway). `routes` maps a path to
 * a JSON body or a handler; anything else is a 404. Card images get a 1x1 PNG.
 */
export async function mockScryfall(page: Page, routes: Record<string, unknown | Handler> = {}) {
  const calls: string[] = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route('https://cards.scryfall.io/**', (r) => r.fulfill({ body: png, contentType: 'image/png' }));
  await page.route('https://api.scryfall.com/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    calls.push(`${req.method()} ${decodeURIComponent(url.pathname + url.search)}`);
    if (url.pathname === '/sets' && !routes['/sets']) return route.fulfill({ json: { data: ['dom', 'mh2', 'cmm', 'lea', '4ed'].map((code) => ({ code })) } });
    const r = routes[url.pathname];
    const body = typeof r === 'function' ? (r as Handler)(url, req.postDataJSON?.() ?? null) : r;
    if (body === undefined) return route.fulfill({ status: 404, json: { object: 'error', status: 404 } });
    return route.fulfill({ json: body });
  });
  return calls;
}

/** Calibration for the synthetic scene (as if the user had tapped the four corners). */
export async function seedCalibration(page: Page) {
  await page.evaluate((c) => {
    localStorage.setItem(
      'cardfall.calibration.v1',
      JSON.stringify({
        version: 1,
        corners: c,
        videoW: 720,
        videoH: 1280,
        collectorRoi: { u0: 0.035, v0: 0.928, u1: 0.5, v1: 0.99 },
        titleRoi: { u0: 0.07, v0: 0.045, u1: 0.74, v1: 0.105 },
        savedAt: 'e2e',
      }),
    );
  }, corners());
}

export async function seedInventory(page: Page, items: unknown[]) {
  await page.evaluate(
    (list) =>
      new Promise<void>((res, rej) => {
        const r = indexedDB.open('cardfall-inventory');
        r.onupgradeneeded = () => r.result.createObjectStore('items');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const tx = r.result.transaction('items', 'readwrite');
          for (const i of list as { key: string }[]) tx.objectStore('items').put(i, i.key);
          tx.oncomplete = () => res();
        };
      }),
    items,
  );
}

export async function inventory(page: Page): Promise<{ name: string; finish: string; condition: string; copies: { status: string }[] }[]> {
  return page.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('cardfall-inventory');
        r.onsuccess = () => {
          const g = r.result.transaction('items').objectStore('items').getAll();
          g.onsuccess = () => res(g.result);
        };
      }),
  );
}

export function item(n: number, name: string, statuses: string[], o: Record<string, unknown> = {}) {
  const id = `0000000${n}-0000-4000-8000-000000000000`;
  return {
    key: `${id}|nonfoil|NM`,
    scryfallId: id,
    name,
    set: 'dom',
    setName: 'Dominaria',
    number: String(n),
    rarity: 'rare',
    colors: [],
    typeLine: '',
    finish: 'nonfoil',
    condition: 'NM',
    addedAt: '2026-12-01T00:00:00Z',
    updatedAt: `2026-12-01T0${n}:00:00Z`,
    prices: { cardmarket: 1, tcgplayer: 2, cardkingdom: 3 },
    pricesUpdatedAt: new Date().toISOString(),
    copies: statuses.map((s, i) => ({ id: `${n}-${i}`, status: s, addedAt: 'x' })),
    ...o,
  };
}

/** Opens the app with a calibration and starts the camera. */
export async function startScanning(page: Page) {
  await page.goto('/');
  await seedCalibration(page);
  await page.reload();
  await page.click('#btn-start');
  await expect(page.locator('#start')).toBeHidden();
}

/** Opens the app without the camera (inventory / backup tests). */
export async function openWithoutCamera(page: Page) {
  await page.goto('/');
  await page.evaluate(() => (document.getElementById('start')!.hidden = true));
}

/**
 * Mocks the daily price extract (prices/v2 + prices/hist, written by scripts/fetch-prices.mjs). `rows` maps a
 * Scryfall id to its v2 row; `hist` maps it to day arrays in cents (encoded here like the real files).
 */
export async function mockPrices(
  page: Page,
  rows: Record<string, unknown>,
  hist: Record<string, Partial<Record<'c' | 't' | 'k', ((number | null)[] | null)[]>>> = {},
  date = new Date().toISOString().slice(0, 10),
) {
  const days = 90;
  const from = new Date(Date.parse(date) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const deltas = (a: (number | null)[]) => {
    let prev: number | null = null;
    return a.map((v) => {
      if (v == null) return null;
      const d = prev == null ? v : v - prev;
      prev = v;
      return d;
    });
  };
  await page.route('**/prices/v2/**', (r) => {
    const name = new URL(r.request().url()).pathname.split('/').pop()!;
    if (name === 'meta.json') return r.fulfill({ json: { date, count: Object.keys(rows).length, history: { from, days } } });
    const prefix = name.replace('.json', '');
    return r.fulfill({ json: Object.fromEntries(Object.entries(rows).filter(([id]) => id[0] === prefix)) });
  });
  await page.route('**/prices/hist/**', (r) => {
    const prefix = new URL(r.request().url()).pathname.split('/').pop()!.replace('.json', '');
    const cards = Object.fromEntries(
      Object.entries(hist)
        .filter(([id]) => id.slice(0, 2) === prefix)
        .map(([id, row]) => [id, Object.fromEntries(Object.entries(row).map(([k, fins]) => [k, fins!.map((a) => (a ? deltas(a) : null))]))]),
    );
    return r.fulfill({ json: { from, days, cards } });
  });
}
