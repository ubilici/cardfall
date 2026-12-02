import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { inventory, item, mockScryfall, openWithoutCamera, scryCard, seedInventory } from './helpers';

async function openMenu(page: Page) {
  await page.click('#counter');
  await page.click('.inv-head button:last-child');
}

const summary = async (page: Page) =>
  (await inventory(page))
    .map((i) => `${i.name}:${i.copies.length}`)
    .sort()
    .join(', ');

test('backup download, restore by merge and by replace, invalid file', async ({ page }, info) => {
  await mockScryfall(page);
  await page.goto('/');
  await seedInventory(page, [item(1, 'Llanowar Elves', ['keep', 'sale']), item(2, 'Sol Ring', ['keep'])]);
  await page.reload();
  await openWithoutCamera(page);

  await page.click('#counter');
  await expect(page.locator('.backup-nudge')).toBeVisible();
  await page.click('.inv-head button:last-child');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Download backup')]);
  const backup = JSON.parse(readFileSync((await dl.path())!, 'utf8'));
  expect(backup).toMatchObject({ app: 'cardfall', kind: 'backup', version: 1 });
  expect(backup.inventory).toHaveLength(2);
  await expect(page.locator('.backup-nudge')).toHaveCount(0);

  // Edited backup: one more Elves copy, Sol Ring gone, a new card.
  backup.inventory[0].copies.push({ id: '1-9', status: 'deck', addedAt: 'x' });
  backup.inventory = backup.inventory.filter((i: { name: string }) => i.name !== 'Sol Ring');
  backup.inventory.push(item(3, 'Counterspell', ['sale']));
  const file = info.outputPath('backup.json');
  writeFileSync(file, JSON.stringify(backup));

  const restore = async (replace: boolean) => {
    page.once('dialog', (d) => (replace ? d.accept() : d.dismiss()));
    await page.click('.inv-head button:last-child');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Restore…')]);
    await chooser.setFiles(file);
  };
  await restore(false);
  await expect.poll(() => summary(page)).toBe('Counterspell:1, Llanowar Elves:3, Sol Ring:1');
  await restore(true);
  await expect.poll(() => summary(page)).toBe('Counterspell:1, Llanowar Elves:3');

  writeFileSync(file, JSON.stringify({ hello: 1 }));
  await page.click('.inv-head button:last-child');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Restore…')]);
  await chooser.setFiles(file);
  await expect(page.locator('.toast').last()).toHaveText(/Not a Cardfall backup file/);
});

test('Moxfield CSV import resolves cards and reports misses', async ({ page }, info) => {
  const db = [
    scryCard({ id: '11111111-1111-4111-8111-111111111111' }),
    scryCard({ id: '22222222-2222-4222-8222-222222222222', name: 'Ragavan, Nimble Pilferer', set: 'mh2', collector_number: '138', usd: '60.00' }),
    scryCard({ id: '33333333-3333-4333-8333-333333333333', name: 'Sol Ring', set: 'cmm', collector_number: '410', finishes: ['nonfoil', 'foil', 'etched'] }),
  ];
  type Ident = { id?: string; set?: string; collector_number?: string; name?: string };
  await mockScryfall(page, {
    '/cards/collection': (_url: URL, body: unknown) => ({
      data: (body as { identifiers: Ident[] }).identifiers
        .map((i) => db.find((c) => (i.id && c.id === i.id) || (i.collector_number && c.set === i.set && c.collector_number === i.collector_number) || (i.name && c.name === i.name)))
        .filter(Boolean),
      not_found: [],
    }),
  });
  await openWithoutCamera(page);
  const file = info.outputPath('moxfield.csv');
  writeFileSync(
    file,
    `"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number"
"3","1","Llanowar Elves","dom","Near Mint","English","","","2026-01-01","168"
"1","0","Ragavan, Nimble Pilferer","mh2","Lightly Played","English","foil","","2026-01-01","138"
"2","0","Sol Ring","","Near Mint","English","etched","","2026-01-01",""
"1","0","Totally Fake Card","xyz","Near Mint","English","","","2026-01-01","1"
`,
  );
  await openMenu(page);
  page.once('dialog', (d) => d.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Import collection CSV…')]);
  await chooser.setFiles(file);
  await expect(page.locator('.inv-menu')).toContainText('Imported 6 cards');
  await expect(page.locator('.not-found')).toContainText('Line 5: 1× Totally Fake Card');
  const inv = await inventory(page);
  const by = (n: string) => inv.find((i) => i.name === n)!;
  expect(by('Llanowar Elves').copies.map((c) => c.status).sort()).toEqual(['keep', 'keep', 'sale']);
  expect(by('Ragavan, Nimble Pilferer')).toMatchObject({ finish: 'foil', condition: 'LP' });
  expect(by('Sol Ring')).toMatchObject({ finish: 'etched' });
});
