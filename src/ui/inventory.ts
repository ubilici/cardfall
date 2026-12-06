// Inventory, minimal: totals line, search, status tabs, list. Exports live in the ⋯ menu,
// per-card editing in the card sheet.

import { collectionCsv, CSV_FORMATS, forSaleCsv } from '../csv';
import {
  addCopyLike,
  ALL_SITES,
  headlinePrice,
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
  movers,
  valueChange,
  updateCopy,
  type CopyStatus,
  type Currency,
  type InventoryItem,
  type Site,
  type SortKey,
} from '../inventory';
import { backupBlob, lastBackupAt, parseBackup, persistState, requestPersistence, restoreBackup } from '../backup';
import { rowsFromCsv, runImport, type ImportResult } from '../importer';
import { fillStoreLinks, historyWindow, priceHistory, priceMeta, priceRow, refreshInventoryPrices, rowPrices, searchLink, type PriceHistory } from '../prices';
import type { Finish } from '../scryfall';
import { download, h, toast } from './dom';
import { priceChart } from './priceChart';
import { priceLine, SITE_NAME } from './sites';

const PAGE = 200;
const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];
const HIST_KEY = 'cardfall.inventory.history';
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
  /** Shown when the daily price extract is missing or stale (the daily sync failed). */
  private ckNote = '';
  /** Price history of the open card (undefined = loading) and the chart's site + range. */
  private hist: { key: string; data: PriceHistory | null | undefined } | null = null;
  private histSite: Site = 'tcgplayer';
  private histRange: Range = 30;
  /** Stores whose prices are shown (Settings → Price sources); set by the app. */
  sites: Site[] = [...ALL_SITES];
  /** Card Kingdom page of the open card (from the daily extract). */
  private ckLinks = new Map<string, string | null>();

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
    void priceMeta().then((m) => {
      const days = m ? Math.floor((Date.now() - Date.parse(m.date)) / 86400000) : Infinity;
      const note = !m ? 'Card Kingdom prices and price history are unavailable right now.' : days > 2 ? `Daily prices are from ${m.date} (${days} days old).` : '';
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
      this.sites,
    );
  }

  /** Copies of an item that count for the current tab. */
  private qty(i: InventoryItem) {
    return this.tab === 'all' ? i.copies.length : i.copies.filter((c) => c.status === this.tab).length;
  }

  private render() {
    if (this.el.hidden) return;
    const list = this.list();
    const t = totals(list, this.sites);
    const ck = this.sites.includes('cardkingdom');
    const tcg = this.sites.includes('tcgplayer');
    const pick = (s: (typeof t)[number]) => (this.tab === 'all' ? s.total : this.tab === 'sale' ? s.forSale : this.tab === 'keep' ? s.keep : s.inDeck);
    const bl = buylistTotals(list);
    const pickBl = (b: typeof bl) => (this.tab === 'all' ? b.total : this.tab === 'sale' ? b.forSale : this.tab === 'keep' ? b.keep : b.inDeck);
    const cards = list.reduce((n, i) => n + this.qty(i), 0);
    const all = allItems();
    const week = tcg ? valueChange(list, (i) => this.qty(i)) : null;

    this.summary.replaceChildren(
      h('div', { class: 'inv-count' }, `${cards}`, h('span', {}, cards === 1 ? ' card' : ' cards')),
      h(
        'div',
        { class: 'inv-values' },
        ...t.map((s) => h('div', {}, h('b', {}, formatMoney(pick(s), s.currency)), h('span', {}, SITE_NAME[s.site]))),
        // What Card Kingdom would pay for these copies (its buylist), when known.
        ...(ck && bl.priced ? [h('div', { class: 'buylist' }, h('b', {}, formatMoney(pickBl(bl), 'USD')), h('span', {}, 'CK buylist'))] : []),
      ),
      // Collection value change over 7 days, on TCGplayer (copies priced then and now).
      ...(week ? [h('div', { class: 'inv-week' }, change(week.change, week.pct, 'USD'), h('span', {}, ' TCGplayer · 7 days'))] : []),
      ...(all.length
        ? [
            h(
              'div',
              { class: 'inv-links' },
              h('button', { class: 'top-link', onclick: () => this.openTop(tcg ? 'tcgplayer' : this.sites[0]) }, 'Top 10 ›'),
              tcg && all.some((i) => i.tcg7 != null) ? h('button', { class: 'top-link movers-link', onclick: () => this.openMovers('up') }, 'Movers ›') : null,
            ),
          ]
        : []),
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
    // One headline price: TCGplayer, else Cardmarket, else Card Kingdom (enabled stores only). All are in the card sheet.
    const hp = headlinePrice(i.prices, this.sites);
    const price = hp ? formatMoney(hp.value, hp.currency) : '—';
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
    this.hist = null;
    this.overlay.hidden = true;
    this.overlay.replaceChildren();
  }

  /** Top 10 most valuable entries on one site (unit NM price, in that site's currency). */
  private openTop(site: Site) {
    if (!this.sites.includes(site)) site = this.sites[0];
    const t = totals(allItems(), this.sites).find((x) => x.site === site)!;
    this.overlay.hidden = false;
    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-menu' },
        h('div', { class: 'inv-head' }, h('div', { class: 'inv-title' }, 'Most valuable'), h('button', { class: 'icon plain', title: 'Close', onclick: () => this.closeOverlay() }, '✕')),
        h(
          'div',
          { class: 'segmented' },
          ...this.sites.map((id) => h('button', { class: id === site ? 'on' : '', onclick: () => this.openTop(id) }, SITE_NAME[id])),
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

  /** Biggest TCGplayer price changes of the last 7 days, by money (per copy). */
  private openMovers(dir: 'up' | 'down') {
    const list = movers(allItems(), dir);
    this.overlay.hidden = false;
    this.overlay.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-menu movers' },
        h(
          'div',
          { class: 'inv-head' },
          h('div', { class: 'inv-title' }, 'Movers'),
          h('span', { class: 'muted small' }, 'TCGplayer · 7 days'),
          h('button', { class: 'icon plain', title: 'Close', onclick: () => this.closeOverlay() }, '✕'),
        ),
        h(
          'div',
          { class: 'segmented' },
          h('button', { class: dir === 'up' ? 'on' : '', onclick: () => this.openMovers('up') }, 'Up'),
          h('button', { class: dir === 'down' ? 'on' : '', onclick: () => this.openMovers('down') }, 'Down'),
        ),
        list.length
          ? h(
              'ol',
              { class: 'top-list' },
              ...list.map((m) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    { class: 'inv-row', onclick: () => this.openCard(m.item.key) },
                    h('img', { class: 'thumb', src: m.item.image ?? '', loading: 'lazy', alt: '' }),
                    h(
                      'div',
                      { class: 'inv-main' },
                      h('div', { class: 'inv-name' }, m.item.name),
                      h(
                        'div',
                        { class: 'inv-sub' },
                        `${m.item.set.toUpperCase()} #${m.item.number} · ${formatMoney(m.price, 'USD')}`,
                        m.item.finish !== 'nonfoil' ? h('span', { class: 'foil-tag' }, FINISH_LABEL[m.item.finish]) : null,
                      ),
                    ),
                    h('div', { class: 'inv-right mover-change' }, change(m.change, m.pct, 'USD', true)),
                  ),
                ),
              ),
            )
          : h('p', { class: 'empty' }, dir === 'up' ? 'Nothing went up this week.' : 'Nothing went down this week.'),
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
        h('button', { class: 'wide', onclick: () => csv(forSaleCsv(allItems(), this.sites), `cardfall-for-sale-${stamp}.csv`) }, 'Export for-sale list (CSV)'),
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
    try {
      const saved = JSON.parse(localStorage.getItem(HIST_KEY) ?? '{}') as { site?: Site; range?: Range };
      if (saved.site && SITES.some((x) => x.id === saved.site)) this.histSite = saved.site;
      if (saved.range && RANGES.includes(saved.range)) this.histRange = saved.range;
    } catch {
      /* defaults */
    }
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
          ),
          h('button', { class: 'icon plain', title: 'Close', onclick: () => this.closeOverlay() }, '✕'),
        ),
        h(
          'div',
          { class: 'price-lines' },
          ...this.sites.map((id) => priceLine(id, item.prices[id], this.link(item, id))),
          this.sites.includes('cardkingdom') && item.ckBuylist != null ? h('div', { class: 'muted small buylist-line' }, `Card Kingdom buys at ${formatMoney(item.ckBuylist, 'USD')}`) : null,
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
        this.historyView(item),
      ),
    );
  }

  /** Store page of an item: exact when known (Scryfall links, the extract's Card Kingdom link), else a name search. */
  private link(item: InventoryItem, site: Site): string | null {
    if (site === 'cardkingdom') {
      const k = `${item.scryfallId}|${item.finish}`;
      if (!this.ckLinks.has(k)) {
        this.ckLinks.set(k, null);
        void priceRow(item.scryfallId).then((row) => {
          const link = rowPrices(row, item.finish).ckLink;
          this.ckLinks.set(k, link ?? searchLink('cardkingdom', item.name));
          if (this.openKey === item.key) this.renderCard();
        });
      }
      return this.ckLinks.get(k) ?? null;
    }
    if (!item.links) {
      void fillStoreLinks(item).catch(() => undefined);
      return searchLink(site, item.name);
    }
    return item.links[site] ?? searchLink(site, item.name);
  }

  /** Price history: site tabs, headline price + change over the range, chart, range tabs, low/high. */
  private historyView(item: InventoryItem): HTMLElement {
    const key = `${item.scryfallId}|${item.finish}`;
    if (this.hist?.key !== key) {
      this.hist = { key, data: undefined };
      void priceHistory(item.scryfallId, item.finish).then((data) => {
        if (this.hist?.key !== key) return;
        this.hist.data = data;
        if (data && !data.series[this.histSite]) this.histSite = this.sites.find((x) => data.series[x]) ?? this.histSite;
        this.renderCard();
      });
    }
    const data = this.hist.data;
    if (data === undefined) return h('div', { class: 'history muted small' }, 'Loading price history…');
    if (!data) return h('div', { class: 'history muted small' }, 'No price history for this printing yet.');
    const save = () => {
      try {
        localStorage.setItem(HIST_KEY, JSON.stringify({ site: this.histSite, range: this.histRange }));
      } catch {
        /* not remembered */
      }
      this.renderCard();
    };
    if (!this.sites.includes(this.histSite)) this.histSite = this.sites.find((x) => data.series[x]) ?? this.sites[0];
    const site = SITES.find((x) => x.id === this.histSite)!;
    const w = historyWindow(data, site.id, this.histRange);
    return h(
      'div',
      { class: 'history' },
      h(
        'div',
        { class: 'segmented sites' },
        ...this.sites.map((id) =>
          h('button', { class: id === site.id ? 'on' : '', disabled: !data.series[id], onclick: () => ((this.histSite = id), save()) }, SITE_NAME[id]),
        ),
      ),
      w
        ? h(
            'div',
            { class: 'history-body' },
            h('div', { class: 'hist-hero' }, h('b', {}, formatMoney(w.last, site.currency)), change(w.change, w.pct, site.currency)),
            h('div', { class: 'muted small' }, `last ${this.histRange} days`),
            priceChart(w.values, w.from, site.currency),
            h('div', { class: 'muted small' }, `low ${formatMoney(w.low, site.currency)} · high ${formatMoney(w.high, site.currency)}`),
          )
        : h('p', { class: 'muted small' }, `No ${SITE_NAME[site.id]} prices in the last ${this.histRange} days.`),
      h(
        'div',
        { class: 'segmented ranges' },
        ...RANGES.map((r) => h('button', { class: r === this.histRange ? 'on' : '', onclick: () => ((this.histRange = r), save()) }, `${r} days`)),
      ),
    );
  }
}

/** "▲ $1.20 (+4.6%)" in the good / bad colour; `stacked` puts the percentage on its own line. */
function change(v: number, pct: number, currency: Currency, stacked = false) {
  if (Math.abs(v) < 0.005) return h('span', { class: 'chg flat' }, 'no change');
  const up = v > 0;
  const money = formatMoney(Math.abs(v), currency);
  const p = `${up ? '+' : '−'}${Math.abs(pct * 100).toFixed(1)}%`;
  return stacked
    ? h('span', { class: `chg ${up ? 'up' : 'down'}` }, `${up ? '▲' : '▼'} ${money}`, h('span', { class: 'pct' }, p))
    : h('span', { class: `chg ${up ? 'up' : 'down'}` }, `${up ? '▲' : '▼'} ${money} (${p})`);
}
