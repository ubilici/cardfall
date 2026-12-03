// Inventory, minimal: totals line, search, status tabs, list. Exports live in the ⋯ menu,
// per-card editing in the card sheet.

import { collectionCsv, CSV_FORMATS, forSaleCsv } from '../csv';
import {
  addCopyLike,
  allItems,
  CONDITIONS,
  deleteItem,
  formatMoney,
  getItem,
  matches,
  onInventoryChange,
  removeCopy,
  setCondition,
  setFinish,
  SITES,
  SORT_LABEL,
  sortItems,
  STATUS_LABEL,
  STATUSES,
  totals,
  buylistTotals,
  updateCopy,
  type CopyStatus,
  type Currency,
  type InventoryItem,
  type Site,
  type SortKey,
} from '../inventory';
import { backupBlob, lastBackupAt, parseBackup, persistState, requestPersistence, restoreBackup } from '../backup';
import { rowsFromCsv, runImport, type ImportResult } from '../importer';
import { ckMeta, refreshInventoryPrices } from '../prices';
import type { Finish } from '../scryfall';
import { download, h, toast } from './dom';

const PAGE = 200;
const SITE_NAME: Record<Site, string> = { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer', cardkingdom: 'Card Kingdom' };
const FINISH_LABEL: Record<Finish, string> = { nonfoil: 'Non-foil', foil: 'Foil', etched: 'Etched' };

type Tab = 'all' | CopyStatus;

const SORT_KEY = 'cardfall.inventory.sort';
function loadSort(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY);
    if (v && v in SORT_LABEL) return v as SortKey;
  } catch {
    /* storage blocked */
  }
  return 'added-desc';
}

export class InventoryView {
  readonly el: HTMLElement;
  private summary = h('div', { class: 'inv-summary' });
  private tabs = h('div', { class: 'inv-tabs' });
  private listEl = h('div', { class: 'inv-list' });
  private overlay = h('div', { class: 'inv-overlay', hidden: true });
  private text = '';
  private tab: Tab = 'all';
  private sort: SortKey = loadSort();
  private shown = PAGE;
  private openKey: string | null = null;
  private queued = false;
  /** Shown when the Card Kingdom extract is missing or stale (the daily sync failed). */
  private ckNote = '';

  constructor(onClose: () => void) {
    const search = h('input', {
      type: 'search',
      class: 'inv-search',
      placeholder: 'Search',
      oninput: () => {
        this.text = search.value.trim();
        this.shown = PAGE;
        this.render();
      },
    });
    const sortSelect = h(
      'select',
      {
        class: 'inv-sort',
        title: 'Sort',
        onchange: () => {
          this.sort = sortSelect.value as SortKey;
          try {
            localStorage.setItem(SORT_KEY, this.sort);
          } catch {
            /* not remembered: fine */
          }
          this.shown = PAGE;
          this.render();
        },
      },
      ...(Object.keys(SORT_LABEL) as SortKey[]).map((k) => h('option', { value: k, selected: k === this.sort }, SORT_LABEL[k])),
    );
    this.el = h(
      'section',
      { class: 'panel inv-panel', hidden: true },
      h(
        'div',
        { class: 'inv-head' },
        h('button', { class: 'icon plain', title: 'Close', onclick: onClose }, '✕'),
        h('div', { class: 'inv-title' }, 'Inventory'),
        h('button', { class: 'icon plain', title: 'More', onclick: () => this.openMenu() }, '⋯'),
      ),
      this.summary,
      h('div', { class: 'inv-tools' }, search, sortSelect),
      this.tabs,
      this.listEl,
      this.overlay,
    );
    this.overlay.addEventListener('click', (e) => e.target === this.overlay && this.closeOverlay());
    onInventoryChange(() => this.queueRender());
  }

  show() {
    this.el.hidden = false;
    this.render();
    void ckMeta().then((m) => {
      const days = m ? Math.floor((Date.now() - Date.parse(m.date)) / 86400000) : Infinity;
      const note = !m ? 'Card Kingdom prices are unavailable right now.' : days > 2 ? `Card Kingdom prices are from ${m.date} (${days} days old).` : '';
      if (note !== this.ckNote) {
        this.ckNote = note;
        this.render();
      }
    });
  }

  hide() {
    this.el.hidden = true;
    this.closeOverlay();
  }

  private queueRender() {
    if (this.el.hidden || this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.render();
    });
  }

  /** Items matching search + tab, in the chosen order. */
  private list(): InventoryItem[] {
    return sortItems(
      allItems().filter((i) => matches(i, { text: this.text || undefined, status: this.tab === 'all' ? undefined : this.tab })),
      this.sort,
    );
  }

  /** Copies of an item that count for the current tab. */
  private qty(i: InventoryItem) {
    return this.tab === 'all' ? i.copies.length : i.copies.filter((c) => c.status === this.tab).length;
  }

  private render() {
    if (this.el.hidden) return;
    const list = this.list();
    const t = totals(list);
    const pick = (s: (typeof t)[number]) => (this.tab === 'all' ? s.total : this.tab === 'sale' ? s.forSale : this.tab === 'keep' ? s.keep : s.inDeck);
    const bl = buylistTotals(list);
    const pickBl = (b: typeof bl) => (this.tab === 'all' ? b.total : this.tab === 'sale' ? b.forSale : this.tab === 'keep' ? b.keep : b.inDeck);
    const cards = list.reduce((n, i) => n + this.qty(i), 0);
    const all = allItems();

    this.summary.replaceChildren(
      h('div', { class: 'inv-count' }, `${cards}`, h('span', {}, cards === 1 ? ' card' : ' cards')),
      h(
        'div',
        { class: 'inv-values' },
        ...t.map((s) => h('div', {}, h('b', {}, formatMoney(pick(s), s.currency)), h('span', {}, SITE_NAME[s.site]))),
        // What Card Kingdom would pay for these copies (its buylist), when known.
        ...(bl.priced ? [h('div', { class: 'buylist' }, h('b', {}, formatMoney(pickBl(bl), 'USD')), h('span', {}, 'CK buylist'))] : []),
      ),
      ...(all.length ? [h('button', { class: 'top-link', onclick: () => this.openTop('tcgplayer') }, 'Top 10 ›')] : []),
      ...(this.ckNote ? [h('div', { class: 'ck-note' }, this.ckNote)] : []),
      ...this.backupReminder(),
    );

    const count = (tab: Tab) => all.reduce((n, i) => n + (tab === 'all' ? i.copies.length : i.copies.filter((c) => c.status === tab).length), 0);
    this.tabs.replaceChildren(
      ...(['all', ...STATUSES] as Tab[]).map((tab) =>
        h(
          'button',
          {
            class: tab === this.tab ? 'on' : '',
            onclick: () => {
              this.tab = tab;
              this.shown = PAGE;
              this.render();
            },
          },
          tab === 'all' ? 'All' : STATUS_LABEL[tab],
          h('span', { class: 'n' }, String(count(tab))),
        ),
      ),
    );

    const rows = list.slice(0, this.shown).map((i) => this.row(i));
    this.listEl.replaceChildren(...(rows.length ? rows : [h('p', { class: 'empty' }, all.length ? 'No matches.' : 'Scanned cards will appear here.')]));
    if (list.length > this.shown)
      this.listEl.append(h('button', { class: 'more', onclick: () => ((this.shown += PAGE), this.render()) }, `Show ${Math.min(PAGE, list.length - this.shown)} more`));
    if (this.openKey) this.renderCard();
  }

  private row(i: InventoryItem) {
    // One headline price: TCGplayer, else Cardmarket. All three are in the card sheet.
    const usd = i.prices.tcgplayer;
    const price = usd != null ? formatMoney(usd, 'USD') : formatMoney(i.prices.cardmarket, 'EUR');
    const qty = this.qty(i);
    return h(
      'button',
      { class: 'inv-row', onclick: () => this.openCard(i.key) },
      h('img', { class: 'thumb', src: i.image ?? '', loading: 'lazy', alt: '' }),
      h(
        'div',
        { class: 'inv-main' },
        h('div', { class: 'inv-name' }, i.name),
        h(
          'div',
          { class: 'inv-sub' },
          `${i.set.toUpperCase()} #${i.number}`,
          i.finish !== 'nonfoil' ? h('span', { class: 'foil-tag' }, FINISH_LABEL[i.finish]) : null,
          i.condition !== 'NM' ? ` · ${i.condition}` : '',
        ),
      ),
      h('div', { class: 'inv-right' }, h('div', { class: 'inv-price' }, price), qty > 1 ? h('div', { class: 'inv-qty' }, `×${qty}`) : null),
    );
  }

  /** Nudge when there is data but no recent backup (the inventory lives only on this device). */
  private backupReminder(): HTMLElement[] {
    if (!allItems().length) return [];
    const last = lastBackupAt();
    const days = last ? Math.floor((Date.now() - last.getTime()) / 86400000) : Infinity;
    if (days < 7) return [];
    return [h(
      'button',
      { class: 'backup-nudge', onclick: () => this.downloadBackup() },
      last ? `Last backup ${days} days ago — back up now` : 'Not backed up yet — back up now',
    )];
  }

  private downloadBackup() {
    download(backupBlob(), `cardfall-backup-${new Date().toISOString().slice(0, 10)}.json`);
    void requestPersistence();
    this.render();
  }

  private restoreFromFile() {
    const input = h('input', { type: 'file', accept: 'application/json,.json' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const backup = parseBackup(JSON.parse(await file.text()));
        const n = backup.inventory.reduce((s, i) => s + i.copies.length, 0);
        const have = allItems().length > 0;
        const replace = have && confirm(`Backup from ${backup.exportedAt.slice(0, 10)} with ${n} cards.\n\nOK = replace the current inventory\nCancel = merge into it`);
        const res = await restoreBackup(backup, replace ? 'replace' : 'merge');
        this.closeOverlay();
        toast(`Restored — ${res.copies} cards in inventory`);
        if (res.calibrationRestored || res.settingsRestored) setTimeout(() => location.reload(), 1500);
      } catch (e) {
        toast(`Restore failed: ${e instanceof Error ? e.message : e}`, 4000);
      }
    };
    input.click();
  }

  private importCsv() {
    const input = h('input', { type: 'file', accept: '.csv,text/csv' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const { rows, skipped } = rowsFromCsv(await file.text());
        const cards = rows.reduce((n, r) => n + r.qty, 0);
        if (!rows.length) throw new Error('No card rows found.');
        if (!confirm(`Import ${cards} cards (${rows.length} rows) from ${file.name}?${skipped ? `\n${skipped} empty rows will be skipped.` : ''}`)) return;
        this.closeOverlay();
        toast('Looking up cards on Scryfall…');
        const res = await runImport(rows, (done, total) => {
          if (total > 75) toast(`Looking up cards… ${done}/${total}`, 1200);
        });
        this.showImportResult(res);
      } catch (e) {
        toast(`Import failed: ${e instanceof Error ? e.message : e}`, 4000);
      }
    };
    input.click();
  }

  private showImportResult(res: ImportResult) {
    this.overlay.hidden = false;
    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-menu' },
        h('div', { class: 'inv-name big' }, `Imported ${res.added} card${res.added === 1 ? '' : 's'}`),
        h('div', { class: 'muted' }, `${res.entries} entries added or merged.`),
        res.notFound.length
          ? h(
              'div',
              {},
              h('div', { class: 'menu-label' }, `${res.notFound.length} rows not found on Scryfall:`),
              h(
                'ul',
                { class: 'not-found' },
                ...res.notFound.map((r) => h('li', {}, `Line ${r.line}: ${r.qty}× ${r.name ?? r.scryfallId ?? '?'}${r.set ? ` (${r.set.toUpperCase()}${r.number ? ` #${r.number}` : ''})` : ''}`)),
              ),
            )
          : null,
        h('button', { class: 'wide', onclick: () => this.closeOverlay() }, 'Done'),
      ),
    );
  }

  // ---- overlays ---------------------------------------------------------------------------

  private closeOverlay() {
    this.openKey = null;
    this.overlay.hidden = true;
    this.overlay.replaceChildren();
  }

  /** Top 10 most valuable entries on one site (unit NM price, in that site's currency). */
  private openTop(site: Site) {
    const t = totals(allItems()).find((x) => x.site === site)!;
    this.overlay.hidden = false;
    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-menu' },
        h('div', { class: 'inv-head' }, h('div', { class: 'inv-title' }, 'Most valuable'), h('button', { class: 'icon plain', title: 'Close', onclick: () => this.closeOverlay() }, '✕')),
        h(
          'div',
          { class: 'segmented' },
          ...SITES.map((s) => h('button', { class: s.id === site ? 'on' : '', onclick: () => this.openTop(s.id) }, SITE_NAME[s.id])),
        ),
        t.top.length
          ? h(
              'ol',
              { class: 'top-list' },
              ...t.top.map(({ item, price }) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    { class: 'inv-row', onclick: () => this.openCard(item.key) },
                    h('img', { class: 'thumb', src: item.image ?? '', loading: 'lazy', alt: '' }),
                    h(
                      'div',
                      { class: 'inv-main' },
                      h('div', { class: 'inv-name' }, item.name),
                      h('div', { class: 'inv-sub' }, `${item.set.toUpperCase()} #${item.number}`, item.finish !== 'nonfoil' ? h('span', { class: 'foil-tag' }, FINISH_LABEL[item.finish]) : null),
                    ),
                    h('div', { class: 'inv-right' }, h('div', { class: 'inv-price' }, formatMoney(price, t.currency)), item.copies.length > 1 ? h('div', { class: 'inv-qty' }, `×${item.copies.length}`) : null),
                  ),
                ),
              ),
            )
          : h('p', { class: 'empty' }, `No ${SITE_NAME[site]} prices yet.`),
      ),
    );
  }

  private openMenu() {
    const stamp = new Date().toISOString().slice(0, 10);
    const csv = (text: string, name: string) => download(new Blob([text], { type: 'text/csv' }), name);
    const storage = h('div', { class: 'muted small' });
    this.overlay.hidden = false;
    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-menu' },
        h('div', { class: 'menu-label' }, 'Export collection (CSV)'),
        h('div', { class: 'row' }, ...CSV_FORMATS.map((f) => h('button', { onclick: () => csv(collectionCsv(allItems(), f.id), `cardfall-${f.id}-${stamp}.csv`) }, f.name))),
        h('button', { class: 'wide', onclick: () => this.importCsv() }, 'Import collection CSV…'),
        h('div', { class: 'menu-label' }, 'For sale'),
        h('button', { class: 'wide', onclick: () => csv(forSaleCsv(allItems()), `cardfall-for-sale-${stamp}.csv`) }, 'Export for-sale list (CSV)'),
        h('div', { class: 'menu-label' }, 'Prices'),
        h(
          'button',
          {
            class: 'wide',
            onclick: async () => {
              this.closeOverlay();
              toast('Refreshing prices…');
              try {
                toast(`Updated ${await refreshInventoryPrices(true)} cards`);
              } catch (e) {
                toast(`Price refresh failed: ${e instanceof Error ? e.message : e}`);
              }
            },
          },
          'Refresh prices now',
        ),
        h('div', { class: 'menu-label' }, 'Backup'),
        h(
          'div',
          { class: 'row' },
          h('button', { onclick: () => (this.downloadBackup(), this.closeOverlay()) }, 'Download backup'),
          h('button', { onclick: () => this.restoreFromFile() }, 'Restore…'),
        ),
        storage,
        h('button', { class: 'wide plain', onclick: () => this.closeOverlay() }, 'Cancel'),
      ),
    );
    void persistState().then((st) => {
      const last = lastBackupAt();
      storage.textContent =
        (st === 'persistent' ? 'Storage: persistent ✓' : st === 'best-effort' ? 'Storage: the browser may clear it — keep backups' : 'Storage: unknown') +
        ` · Last backup: ${last ? last.toISOString().slice(0, 10) : 'never'}`;
    });
  }

  private openCard(key: string) {
    this.openKey = key;
    this.overlay.hidden = false;
    this.renderCard();
  }

  private renderCard() {
    const item = this.openKey ? getItem(this.openKey) : undefined;
    if (!item) return this.closeOverlay();
    // Don't rebuild while an asking price is being typed.
    if (this.overlay.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') return;

    const seg = <T extends string>(values: T[], current: T, label: (v: T) => string, on: (v: T) => void) =>
      h('div', { class: 'segmented' }, ...values.map((v) => h('button', { class: v === current ? 'on' : '', onclick: () => on(v) }, label(v))));
    const finishes: Finish[] = item.finish === 'etched' ? ['nonfoil', 'foil', 'etched'] : ['nonfoil', 'foil'];

    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-card' },
        h(
          'div',
          { class: 'inv-card-head' },
          item.image ? h('img', { class: 'inv-card-img', src: item.image, alt: '' }) : null,
          h(
            'div',
            { class: 'inv-main' },
            h('div', { class: 'inv-name big' }, item.name),
            h('div', { class: 'inv-sub' }, `${item.setName} · #${item.number}`),
            h(
              'div',
              { class: 'inv-card-prices' },
              ...SITES.map((s) =>
                h(
                  'div',
                  {},
                  h('span', {}, SITE_NAME[s.id]),
                  h('b', {}, formatMoney(item.prices[s.id], s.currency)),
                  s.id === 'cardkingdom' && item.ckBuylist != null ? h('span', { class: 'buy' }, `buys ${formatMoney(item.ckBuylist, 'USD')}`) : null,
                ),
              ),
            ),
          ),
          h('button', { class: 'icon plain', title: 'Close', onclick: () => this.closeOverlay() }, '✕'),
        ),
        seg(finishes, item.finish, (f) => FINISH_LABEL[f], (f) => {
          this.openKey = setFinish(item.key, f);
          refreshInventoryPrices().catch(() => undefined);
        }),
        seg(CONDITIONS, item.condition, (c) => c, (c) => {
          setCondition(item.key, c);
          this.openKey = item.key.replace(/\|[^|]+$/, `|${c}`);
        }),
        h('div', { class: 'menu-label' }, item.copies.length === 1 ? '1 copy' : `${item.copies.length} copies`),
        ...item.copies.map((c) =>
          h(
            'div',
            { class: 'copy-row' },
            seg(STATUSES, c.status, (s) => STATUS_LABEL[s], (s) => updateCopy(item.key, c.id, { status: s })),
            h('button', { class: 'icon plain remove', title: 'Remove this copy', onclick: () => removeCopy(item.key, c.id) }, '✕'),
            c.status === 'sale'
              ? h(
                  'div',
                  { class: 'ask' },
                  h('input', {
                    type: 'number',
                    inputmode: 'decimal',
                    min: 0,
                    step: 0.01,
                    placeholder: 'Asking price',
                    value: c.askPrice ?? '',
                    onchange: (e: Event) => {
                      const el = e.target as HTMLInputElement;
                      el.blur();
                      updateCopy(item.key, c.id, { askPrice: el.value === '' ? undefined : +el.value, askCurrency: c.askCurrency ?? 'EUR' });
                    },
                  }),
                  h(
                    'select',
                    { onchange: (e: Event) => updateCopy(item.key, c.id, { askCurrency: (e.target as HTMLSelectElement).value as Currency }) },
                    ...(['EUR', 'USD'] as Currency[]).map((cur) => h('option', { selected: cur === (c.askCurrency ?? 'EUR') }, cur)),
                  ),
                )
              : null,
          ),
        ),
        h(
          'div',
          { class: 'row buttons' },
          h(
            'button',
            {
              class: 'plain danger',
              onclick: () => {
                if (confirm(`Delete all copies of ${item.name}?`)) {
                  deleteItem(item.key);
                  this.closeOverlay();
                }
              },
            },
            'Delete',
          ),
          h('button', { onclick: () => addCopyLike(item.key) }, '+ Add copy'),
        ),
      ),
    );
  }
}
