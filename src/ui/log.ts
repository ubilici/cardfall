import { allEntries, clearSession, exportJson, onSessionChange, removeEntry, stats, type ScanEntry } from '../session';
import { findCopy, removeCopy } from '../inventory';
import { download, h, toast } from './dom';

export class LogView {
  readonly el: HTMLElement;
  private list = h('div', { class: 'log-list' });
  private head = h('div', { class: 'log-stats' });

  constructor(onClose: () => void) {
    this.el = h(
      'section',
      { class: 'panel log-panel', hidden: true },
      h(
        'div',
        { class: 'panel-head' },
        h('div', { class: 'sheet-title' }, 'Scan log'),
        h('button', { onclick: onClose }, 'Close'),
      ),
      this.head,
      h(
        'div',
        { class: 'row buttons' },
        h('button', { onclick: () => download(exportJson(), `cardfall-scans-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.json`) }, 'Export debug JSON'),
        h(
          'button',
          {
            class: 'danger',
            onclick: () => {
              if (confirm('Clear the whole scan log?')) clearSession();
            },
          },
          'Clear',
        ),
      ),
      this.list,
    );
    onSessionChange(() => !this.el.hidden && this.render());
  }

  show() {
    this.el.hidden = false;
    this.render();
  }

  hide() {
    this.el.hidden = true;
  }

  private render() {
    const s = stats();
    const pct = (n: number) => (s.total ? Math.round((n / s.total) * 100) : 0);
    this.head.replaceChildren(
      h('span', {}, `${s.total} scans`),
      h('span', { class: 'good' }, `set+number ${s.setNumber} (${pct(s.setNumber)}%)`),
      h('span', {}, `by name ${s.name}`),
      h('span', { class: 'ok' }, `picker ${s.choose}`),
      h('span', { class: 'bad' }, `failed ${s.failed}`),
      h('span', {}, `edited ${s.edited}`),
    );
    const entries = [...allEntries()].reverse();
    this.list.replaceChildren(...(entries.length ? entries.map((e) => this.row(e)) : [h('p', { class: 'muted' }, 'No scans yet.')]));
  }

  private row(e: ScanEntry) {
    const c = e.card;
    return h(
      'details',
      { class: `log-row ${e.status}` },
      h(
        'summary',
        {},
        h('img', { class: 'thumb', src: c?.imageSmall ?? e.thumb, alt: '', loading: 'lazy' }),
        h(
          'div',
          { class: 'log-main' },
          h('div', { class: 'card-name' }, c?.name ?? 'Not recognised'),
          h(
            'div',
            { class: 'card-meta' },
            c ? `${c.set.toUpperCase()} #${c.number}` : '',
            e.finish !== 'nonfoil' ? h('span', { class: 'badge foil' }, e.finish) : null,
            h('span', { class: `badge ${e.status}` }, e.method ?? e.status),
            e.edited ? h('span', { class: 'badge' }, 'edited') : null,
          ),
          h('div', { class: 'muted small' }, `read: ${e.parsed.set ?? '?'} #${e.parsed.number ?? '?'} ${e.parsed.lang ?? ''} · q ${e.quality.overall} · ${e.ms} ms`),
        ),
        e.prices ? h('div', { class: 'log-price' }, e.prices.usd ? `$${e.prices.usd}` : '', h('br'), e.prices.eur ? `${e.prices.eur} €` : '') : null,
      ),
      h(
        'div',
        { class: 'log-detail' },
        h('img', { class: 'crop', src: e.thumb, alt: 'camera' }),
        h('img', { class: 'crop', src: e.crops.collectorOcr, alt: 'collector' }),
        ...e.ocr.collector.map((o) => h('pre', {}, `[${o.pass} ${o.confidence}%] ${o.text || '∅'}`)),
        e.crops.title ? h('img', { class: 'crop', src: e.crops.title, alt: 'title' }) : null,
        e.ocr.title !== undefined ? h('pre', {}, `[title] ${e.ocr.title || '∅'} → ${e.ocr.titleQuery ?? ''}`) : null,
        h(
          'pre',
          { class: 'log' },
          `quality: focus ${e.quality.sharpness} · contrast ${e.quality.contrast} · glare ${(e.quality.glare * 100).toFixed(1)}% · ${e.quality.pxPerMm} px/mm\n` + e.log.join('\n'),
        ),
        h(
          'button',
          {
            class: 'danger small',
            onclick: () => {
              // Undo the whole scan: the log entry and the inventory copy it created.
              const holder = e.inventory ? findCopy(e.inventory.copyId) : undefined;
              const inInventory = !!holder;
              if (holder) removeCopy(holder.key, e.inventory!.copyId);
              removeEntry(e.id);
              toast(inInventory ? 'Scan undone — card removed from inventory' : 'Scan removed from the log');
            },
          },
          e.inventory ? 'Undo scan (remove from inventory)' : 'Remove from log',
        ),
      ),
    );
  }
}
