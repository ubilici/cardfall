import { collectionCsv, CSV_FORMATS, forSaleCsv, type CsvFormat } from '../csv';
import {
  allItems,
  CONDITIONS,
  deleteItem,
  formatMoney,
  getItem,
  matches,
  onInventoryChange,
  removeCopy,
  setCondition,
  SITES,
  STATUS_LABEL,
  STATUSES,
  statusCount,
  totals,
  updateCopy,
  addCopyLike,
  type Condition,
  type CopyStatus,
  type Currency,
  type Filter,
  type InventoryItem,
  type Site,
} from '../inventory';
import { refreshInventoryPrices } from '../prices';
import { clear, download, h, toast } from './dom';

const COLORS = ['W', 'U', 'B', 'R', 'G', 'C', 'M'];
const COLOR_TITLE: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colourless', M: 'Multicolour' };
const RARITIES = ['common', 'uncommon', 'rare', 'mythic', 'special', 'bonus'];
const PAGE = 200;
const SHORT: Record<Site, string> = { cardmarket: 'CM', tcgplayer: 'TCG', cardkingdom: 'CK' };

export class InventoryView {
  readonly el: HTMLElement;
  private totalsEl = h('div', { class: 'inv-totals' });
  private listEl = h('div', { class: 'inv-list' });
  private countEl = h('div', { class: 'muted small' });
  private setSelect = h('select', {});
  private filter: Filter = { priceSite: 'tcgplayer' };
  private sort: 'value' | 'name' | 'added' = 'added';
  private shown = PAGE;
  private sheet = h('div', { class: 'inv-sheet', hidden: true });
  private openKey: string | null = null;
  private renderQueued = false;

  constructor(onClose: () => void) {
    const search = h('input', {
      type: 'search',
      placeholder: 'Search name or type…',
      oninput: () => {
        this.filter.text = search.value.trim() || undefined;
        this.reset();
      },
    });
    const colorChips = h(
      'div',
      { class: 'chips' },
      ...COLORS.map((c) => {
        const b = h(
          'button',
          {
            class: `chip mana-${c}`,
            title: COLOR_TITLE[c],
            onclick: () => {
              const cur = new Set(this.filter.colors ?? []);
              cur.has(c) ? cur.delete(c) : cur.add(c);
              this.filter.colors = [...cur];
              b.classList.toggle('on', cur.has(c));
              this.reset();
            },
          },
          c,
        );
        return b;
      }),
    );
    this.setSelect.onchange = () => {
      this.filter.set = this.setSelect.value || undefined;
      this.reset();
    };
    const select = (label: string, opts: [string, string][], on: (v: string) => void, value = '') =>
      h(
        'label',
        { class: 'mini-field' },
        label,
        h('select', { onchange: (e: Event) => on((e.target as HTMLSelectElement).value) }, ...opts.map(([v, t]) => h('option', { value: v, selected: v === value }, t))),
      );
    const priceInput = (ph: string, key: 'minPrice' | 'maxPrice') =>
      h('input', {
        type: 'number',
        inputmode: 'decimal',
        min: 0,
        step: 0.01,
        placeholder: ph,
        class: 'price-in',
        oninput: (e: Event) => {
          const v = (e.target as HTMLInputElement).value;
          this.filter[key] = v === '' ? undefined : +v;
          this.reset();
        },
      });

    const fmtSelect = h('select', {}, ...CSV_FORMATS.map((f) => h('option', { value: f.id }, f.name)));
    const stamp = () => new Date().toISOString().slice(0, 10);

    this.el = h(
      'section',
      { class: 'panel inv-panel', hidden: true },
      h('div', { class: 'panel-head' }, h('div', { class: 'sheet-title' }, 'Inventory'), h('button', { onclick: onClose }, 'Close')),
      this.totalsEl,
      h(
        'div',
        { class: 'inv-filters' },
        search,
        colorChips,
        h(
          'div',
          { class: 'row' },
          h('label', { class: 'mini-field' }, 'Set', this.setSelect),
          select('Rarity', [['', 'Any'], ...RARITIES.map((r) => [r, r] as [string, string])], (v) => ((this.filter.rarity = v || undefined), this.reset())),
          select('Status', [['', 'Any'], ...STATUSES.map((s) => [s, STATUS_LABEL[s]] as [string, string])], (v) => ((this.filter.status = (v || undefined) as CopyStatus | undefined), this.reset())),
        ),
        h(
          'div',
          { class: 'row' },
          select(
            'Price on',
            SITES.map((s) => [s.id, s.name] as [string, string]),
            (v) => ((this.filter.priceSite = v as Site), this.reset()),
            'tcgplayer',
          ),
          h('label', { class: 'mini-field' }, 'Min', priceInput('0', 'minPrice')),
          h('label', { class: 'mini-field' }, 'Max', priceInput('∞', 'maxPrice')),
          select(
            'Sort',
            [
              ['added', 'Recently added'],
              ['value', 'Value'],
              ['name', 'Name'],
            ],
            (v) => ((this.sort = v as typeof this.sort), this.reset()),
            'added',
          ),
        ),
      ),
      h(
        'div',
        { class: 'row inv-actions' },
        fmtSelect,
        h('button', { onclick: () => download(new Blob([collectionCsv(this.filtered(), fmtSelect.value as CsvFormat)], { type: 'text/csv' }), `cardfall-${fmtSelect.value}-${stamp()}.csv`) }, 'Export CSV'),
        h('button', { onclick: () => download(new Blob([forSaleCsv(this.filtered())], { type: 'text/csv' }), `cardfall-for-sale-${stamp()}.csv`) }, 'For-sale CSV'),
        h(
          'button',
          {
            onclick: async () => {
              toast('Refreshing prices…');
              try {
                toast(`Updated ${await refreshInventoryPrices(true)} printings`);
              } catch (e) {
                toast(`Price refresh failed: ${e instanceof Error ? e.message : e}`);
              }
            },
          },
          'Refresh prices',
        ),
      ),
      this.countEl,
      this.listEl,
      this.sheet,
    );
    onInventoryChange(() => this.queueRender());
  }

  show() {
    this.el.hidden = false;
    this.render();
  }

  hide() {
    this.el.hidden = true;
    this.closeSheet();
  }

  private reset() {
    this.shown = PAGE;
    this.render();
  }

  private queueRender() {
    if (this.el.hidden || this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.render();
    });
  }

  private filtered(): InventoryItem[] {
    const list = allItems().filter((i) => matches(i, this.filter));
    const site = this.filter.priceSite ?? 'tcgplayer';
    if (this.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (this.sort === 'value') list.sort((a, b) => (b.prices[site] ?? -1) - (a.prices[site] ?? -1));
    else list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return list;
  }

  private isFiltered() {
    const f = this.filter;
    return !!(f.text || f.colors?.length || f.set || f.rarity || f.status || f.minPrice != null || f.maxPrice != null);
  }

  private render() {
    if (this.el.hidden) return;
    const all = allItems();
    // set filter options
    const sets = [...new Map(all.map((i) => [i.set, i.setName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const cur = this.filter.set ?? '';
    this.setSelect.replaceChildren(h('option', { value: '' }, 'Any'), ...sets.map(([code, name]) => h('option', { value: code, selected: code === cur }, `${name} (${code.toUpperCase()})`)));

    const list = this.filtered();
    this.renderTotals(list);
    const copies = list.reduce((n, i) => n + i.copies.length, 0);
    this.countEl.textContent = `${list.length} ${list.length === 1 ? 'entry' : 'entries'} · ${copies} card${copies === 1 ? '' : 's'}${this.isFiltered() ? ' (filtered)' : ''}`;
    const rows = list.slice(0, this.shown).map((i) => this.row(i));
    this.listEl.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted' }, all.length ? 'Nothing matches the filters.' : 'No cards yet — scanned cards land here.')]));
    if (list.length > this.shown) this.listEl.append(h('button', { class: 'more', onclick: () => ((this.shown += PAGE), this.render()) }, `Show more (${list.length - this.shown})`));
    if (this.openKey) this.renderSheet();
  }

  private renderTotals(list: InventoryItem[]) {
    const t = totals(list);
    this.totalsEl.replaceChildren(
      ...t.map((s) => {
        const site = SITES.find((x) => x.id === s.site)!;
        return h(
          'details',
          { class: 'site-total' },
          h(
            'summary',
            {},
            h('div', { class: 'site' }, site.name, this.isFiltered() ? h('span', { class: 'muted' }, ' · filtered') : null),
            h('div', { class: 'big' }, formatMoney(s.total, s.currency)),
            h(
              'div',
              { class: 'muted small' },
              `Sale ${formatMoney(s.forSale, s.currency)} · Keep ${formatMoney(s.keep, s.currency)}`,
              s.inDeck ? ` · Deck ${formatMoney(s.inDeck, s.currency)}` : '',
            ),
            s.unpriced ? h('div', { class: 'muted small' }, `${s.unpriced} without price`) : null,
          ),
          h(
            'ol',
            { class: 'top10' },
            ...s.top.map(({ item, price }) =>
              h('li', { onclick: () => this.openSheet(item.key) }, h('span', {}, `${item.name} `, h('span', { class: 'muted' }, item.set.toUpperCase())), h('b', {}, formatMoney(price, s.currency))),
            ),
          ),
        );
      }),
    );
  }

  private row(i: InventoryItem) {
    const counts = STATUSES.map((s) => [s, statusCount(i, s)] as const).filter(([, n]) => n);
    return h(
      'div',
      { class: 'inv-row', onclick: () => this.openSheet(i.key) },
      h('img', { class: 'thumb', src: i.image ?? '', loading: 'lazy', alt: '' }),
      h(
        'div',
        { class: 'log-main' },
        h('div', { class: 'card-name' }, i.name),
        h(
          'div',
          { class: 'card-meta' },
          `${i.set.toUpperCase()} #${i.number}`,
          i.finish !== 'nonfoil' ? h('span', { class: 'badge foil' }, i.finish) : null,
          h('span', { class: 'badge' }, i.condition),
          ...counts.map(([s, n]) => h('span', { class: `badge st-${s}` }, `${n} ${STATUS_LABEL[s]}`)),
        ),
      ),
      h('div', { class: 'qty' }, `×${i.copies.length}`),
      h(
        'div',
        { class: 'inv-prices' },
        ...SITES.map((s) => h('div', {}, h('span', { class: 'muted' }, SHORT[s.id] + ' '), formatMoney(i.prices[s.id], s.currency))),
      ),
    );
  }

  // ---- item editor ----------------------------------------------------------------------

  private openSheet(key: string) {
    this.openKey = key;
    this.sheet.hidden = false;
    this.renderSheet();
  }

  private closeSheet() {
    this.openKey = null;
    this.sheet.hidden = true;
    clear(this.sheet);
  }

  private renderSheet() {
    const item = this.openKey ? getItem(this.openKey) : undefined;
    if (!item) return this.closeSheet();
    // Keep focus while typing an asking price (re-render would otherwise steal it).
    if (this.sheet.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT') return;
    this.sheet.replaceChildren(
      h(
        'div',
        { class: 'sheet inv-editor' },
        h(
          'div',
          { class: 'panel-head' },
          h('div', {}, h('div', { class: 'card-name' }, item.name), h('div', { class: 'card-meta' }, `${item.setName} · ${item.set.toUpperCase()} #${item.number} · ${item.finish}`)),
          h('button', { onclick: () => this.closeSheet() }, 'Close'),
        ),
        h('div', { class: 'row' }, ...SITES.map((s) => h('div', { class: 'price-box' }, h('span', { class: 'muted small' }, s.name), h('b', {}, formatMoney(item.prices[s.id], s.currency))))),
        h(
          'label',
          { class: 'mini-field' },
          'Condition (all copies)',
          h(
            'select',
            {
              onchange: (e: Event) => {
                const c = (e.target as HTMLSelectElement).value as Condition;
                setCondition(item.key, c);
                this.openKey = item.key.replace(/\|[^|]+$/, `|${c}`);
              },
            },
            ...CONDITIONS.map((c) => h('option', { selected: c === item.condition }, c)),
          ),
        ),
        h('div', { class: 'roi-label' }, `Copies (${item.copies.length})`),
        ...item.copies.map((c, n) =>
          h(
            'div',
            { class: 'copy-row' },
            h('span', { class: 'muted' }, `#${n + 1}`),
            h(
              'div',
              { class: 'segmented' },
              ...STATUSES.map((s) => h('button', { class: s === c.status ? 'on' : '', onclick: () => updateCopy(item.key, c.id, { status: s }) }, STATUS_LABEL[s])),
            ),
            c.status === 'sale'
              ? h(
                  'div',
                  { class: 'ask' },
                  h('input', {
                    type: 'number',
                    inputmode: 'decimal',
                    min: 0,
                    step: 0.01,
                    placeholder: 'Ask',
                    value: c.askPrice ?? '',
                    onchange: (e: Event) => {
                      const v = (e.target as HTMLInputElement).value;
                      (e.target as HTMLInputElement).blur();
                      updateCopy(item.key, c.id, { askPrice: v === '' ? undefined : +v, askCurrency: c.askCurrency ?? 'EUR' });
                    },
                  }),
                  h(
                    'select',
                    { onchange: (e: Event) => updateCopy(item.key, c.id, { askCurrency: (e.target as HTMLSelectElement).value as Currency }) },
                    ...(['EUR', 'USD'] as Currency[]).map((cur) => h('option', { selected: cur === (c.askCurrency ?? 'EUR') }, cur)),
                  ),
                )
              : null,
            h('button', { class: 'small danger', title: 'Remove this copy', onclick: () => removeCopy(item.key, c.id) }, '✕'),
          ),
        ),
        h(
          'div',
          { class: 'row buttons' },
          h(
            'button',
            {
              class: 'danger',
              onclick: () => {
                if (confirm(`Delete all ${item.copies.length} copies of ${item.name}?`)) {
                  deleteItem(item.key);
                  this.closeSheet();
                }
              },
            },
            'Delete all',
          ),
          h('button', { onclick: () => addCopyLike(item.key) }, '+ Copy'),
        ),
      ),
    );
  }
}
