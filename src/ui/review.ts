// Review window: shows the recognised card for ~1.5 s with a progress bar.
// Tap anywhere → timer pauses, edit panel opens (set code, collector number, finish).

import type { Recognition } from '../recognize';
import { finishFor } from '../recognize';
import { cardBySetNumber, cardImage, pricesFor, type Finish, type ScryCard } from '../scryfall';
import { cardSummary, type ScanEntry } from '../session';
import { priceRow, rowPrices, searchLink } from '../prices';
import { ALL_SITES, type DailyPrice, type Site } from '../inventory';
import { priceLine } from './sites';
import { playFail, playForCard, soundPrice } from '../sound';
import { sparkleBurst } from './fx';
import { h } from './dom';

export interface ReviewResult {
  entry: ScanEntry;
  removed: boolean;
  /** Final card + finish (after edits), when one was identified. */
  card?: ScryCard;
  finish: Finish;
  /** The card's prices in the daily extract (null: not in it, or not loaded). */
  daily: DailyPrice | null;
  /** Where the card image was on screen, for the fly-to-inventory animation. */
  fly?: { src: string; rect: DOMRect };
}

const num = (v: string | null) => (v == null || v === '' ? null : Number(v));

export class ReviewView {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private bar: HTMLElement;
  private resolve: ((r: ReviewResult) => void) | null = null;
  private entry!: ScanEntry;
  private rec!: Recognition;
  private card: ScryCard | undefined;
  private finish: Finish = 'nonfoil';
  private editing = false;
  /** Open question: "Is this <name>?" (title reads another card) or "Foil?" (★ vs • unclear). */
  private asking: 'name' | 'foil' | null = null;
  /** Daily-extract prices + Card Kingdom page by "id|finish" (undefined key = not loaded yet). */
  private dailyCache = new Map<string, DailyPrice>();
  private dailyPending = new Set<string>();
  /** Pop-in animation only on the first render of a card, not on re-renders. */
  private pop = false;
  private lastSound = '';
  private timer = { start: 0, elapsed: 0, duration: 1500, running: false };
  private raf = 0;

  showDebug = true;
  /** Stores whose prices are shown and used for the sound (Settings → Price sources). */
  sites: Site[] = [...ALL_SITES];
  /** Called when the user starts interacting (edit panel / picker): motion detection should pause. */
  onInteract: (active: boolean) => void = () => {};

  constructor() {
    this.body = h('div', { class: 'review-body' });
    this.bar = h('div', { class: 'review-bar-fill' });
    this.el = h('section', { class: 'review', hidden: true }, this.body, h('div', { class: 'review-bar' }, this.bar));
    this.el.addEventListener('click', (e) => {
      if (!this.editing && !(e.target as HTMLElement).closest('button, input, select, a, details, .picker')) this.openEditor();
    });
  }

  get isOpen() {
    return !this.el.hidden;
  }

  show(entry: ScanEntry, rec: Recognition, duration: number): Promise<ReviewResult> {
    this.entry = entry;
    this.rec = rec;
    this.card = rec.card;
    this.finish = rec.finish;
    this.editing = false;
    this.asking = null;
    this.lastSound = '';
    this.el.hidden = false;
    this.el.classList.remove('flash');
    void this.el.offsetWidth;
    this.el.classList.add('flash');
    if (rec.status === 'choose') {
      this.renderPicker();
      this.onInteract(true);
      this.stopTimer();
    } else {
      this.pop = true;
      if (rec.status === 'matched' && rec.nameCheck) this.ask('name');
      else if (rec.status === 'matched' && this.needsFoilAnswer(rec.card)) this.ask('foil');
      else {
        this.render();
        if (rec.status === 'failed') playFail();
        else this.playPrice();
        this.startTimer(rec.status === 'failed' ? Math.max(duration * 2, 3000) : duration);
      }
    }
    return new Promise((r) => (this.resolve = r));
  }

  // ---- questions: "Is this …?" and "Foil?" ------------------------------------------------

  /** ★ vs • was unclear and this printing exists both ways: the user decides (no silent non-foil). */
  private needsFoilAnswer(card: ScryCard | undefined) {
    const f = card?.finishes ?? [];
    return !!this.rec.foilUnsure && f.includes('nonfoil') && f.some((x) => x !== 'nonfoil');
  }

  /** Shows a question; the timer waits and capture pauses until it is answered. */
  private ask(q: 'name' | 'foil') {
    if (!this.asking) this.onInteract(true);
    this.asking = q;
    this.stopTimer();
    this.render();
  }

  /** Question answered: the next one, or a short look at the result before it is added. */
  private answered() {
    if (this.needsFoilAnswer(this.card) && this.asking !== 'foil') return this.ask('foil');
    this.asking = null;
    this.onInteract(false);
    this.render();
    this.playPrice();
    this.startTimer(800);
  }

  private answer(foil: boolean) {
    if (!this.card) return;
    this.finish = finishFor(this.card, foil);
    this.applyCard(this.card, false);
    this.asking = 'foil';
    this.answered();
  }

  /** "Is this <name>?": keep the set/number match, or take the card the title names. */
  private answerName(card: ScryCard) {
    if (card !== this.card) {
      this.finish = finishFor(card, this.rec.parsed.foil);
      this.applyCard(card, true);
      this.pop = true;
    }
    this.answered();
  }

  private nameQuestion() {
    const nc = this.rec.nameCheck!;
    const c = this.card!;
    return h(
      'div',
      { class: 'foil-ask name-ask' },
      h('div', { class: 'name-ask-q' }, 'Is this ', h('b', {}, c.name), '?'),
      h('div', { class: 'name-ask-read' }, `The title reads “${nc.read}”.`),
      h(
        'div',
        { class: 'name-ask-btns' },
        h('button', { class: 'name-yes primary', onclick: () => this.answerName(c) }, 'Yes'),
        nc.alt ? h('button', { class: 'name-alt', onclick: () => this.answerName(nc.alt!) }, `${nc.alt.name} #${nc.alt.collector_number}`) : null,
        h('button', { class: 'name-edit', onclick: () => this.openEditor() }, 'Edit'),
      ),
    );
  }

  private foilQuestion() {
    return h(
      'div',
      { class: 'foil-ask' },
      h('span', { class: 'foil-ask-q' }, 'Foil?'),
      h('button', { class: 'foil-yes', onclick: () => this.answer(true) }, 'Yes'),
      h('button', { class: 'foil-no', onclick: () => this.answer(false) }, 'No'),
    );
  }

  // ---- timer ----------------------------------------------------------------------------

  private startTimer(duration: number) {
    this.timer = { start: performance.now(), elapsed: 0, duration, running: true };
    this.bar.parentElement!.hidden = false;
    const tick = () => {
      if (!this.timer.running) return;
      const t = this.timer.elapsed + performance.now() - this.timer.start;
      this.bar.style.width = `${Math.min(100, (t / this.timer.duration) * 100)}%`;
      if (t >= this.timer.duration) this.finishReview(false);
      else this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopTimer() {
    if (this.timer.running) this.timer.elapsed += performance.now() - this.timer.start;
    this.timer.running = false;
    cancelAnimationFrame(this.raf);
    this.bar.parentElement!.hidden = true;
  }

  private finishReview(removed: boolean) {
    this.stopTimer();
    if (this.editing || this.asking) this.onInteract(false);
    this.editing = false;
    this.asking = null;
    this.el.classList.remove('editing');
    const img = this.el.querySelector<HTMLImageElement>('.card-img:not(.missing) img');
    const fly = !removed && this.card && img ? { src: img.src, rect: img.getBoundingClientRect() } : undefined;
    this.el.hidden = true;
    const r = this.resolve;
    this.resolve = null;
    const daily = (this.card && this.dailyCache.get(`${this.card.id}|${this.finish}`)) || null;
    r?.({ entry: this.entry, removed, card: this.card, finish: this.finish, daily, fly });
  }

  // ---- rendering ------------------------------------------------------------------------

  private applyCard(card: ScryCard | undefined, edited: boolean) {
    this.card = card;
    this.entry = {
      ...this.entry,
      card: card ? cardSummary(card) : undefined,
      status: card ? 'matched' : this.entry.status,
      finish: this.finish,
      prices: card ? pricesFor(card, this.finish) : undefined,
      edited: this.entry.edited || edited,
      method: edited && card ? (this.entry.method === 'name' && this.rec.status === 'choose' ? 'picked' : 'manual') : this.entry.method,
    };
  }

  private render() {
    const c = this.card;
    const img = c ? cardImage(c, 'normal') : undefined;
    const prices = c ? pricesFor(c, this.finish) : null;
    const popped = this.pop;
    this.pop = false;
    this.body.replaceChildren(
      h(
        'div',
        { class: 'review-card' },
        img
          ? h('div', { class: `card-img ${this.finish !== 'nonfoil' ? 'is-foil' : ''} ${popped ? 'pop' : ''}` }, h('img', { src: img, alt: c!.name }))
          : h('div', { class: 'card-img missing' }, h('img', { src: this.entry.thumb, alt: 'capture' }), h('div', { class: 'missing-label' }, 'Not recognised')),
        h(
          'div',
          { class: 'review-info' },
          h('div', { class: 'card-name' }, c?.name ?? 'Unknown card'),
          c
            ? h(
                'div',
                { class: 'card-meta' },
                `${c.set.toUpperCase()} #${c.collector_number} · ${c.rarity}`,
                this.finish !== 'nonfoil' ? h('span', { class: 'badge foil' }, this.finish === 'etched' ? 'ETCHED' : 'FOIL') : null,
                this.entry.method ? h('span', { class: 'badge' }, this.entry.method) : null,
              )
            : h('div', { class: 'card-meta' }, this.rec.error ?? 'Tap to enter set code and number'),
          prices
            ? h(
                'div',
                { class: 'price-lines' },
                // The daily extract (same source as the inventory and the history) once loaded; Scryfall until then.
                this.sites.includes('cardmarket')
                  ? priceLine('cardmarket', this.daily(c!)?.cardmarket ?? num(prices.eur), c!.purchase_uris?.cardmarket ?? searchLink('cardmarket', c!.name))
                  : null,
                this.sites.includes('tcgplayer')
                  ? priceLine('tcgplayer', this.daily(c!)?.tcgplayer ?? num(prices.usd), c!.purchase_uris?.tcgplayer ?? searchLink('tcgplayer', c!.name))
                  : null,
                this.sites.includes('cardkingdom') ? this.ckLine(c!) : null,
              )
            : null,
          this.asking === 'name' && !this.editing ? this.nameQuestion() : null,
          this.asking === 'foil' && !this.editing ? this.foilQuestion() : null,
          this.showDebug ? this.debugView() : null,
          this.editing ? this.editor() : this.asking ? null : h('div', { class: 'tap-hint' }, 'Tap to edit'),
        ),
      ),
    );
  }

  /** Price sound for the current card + finish; replays only when one of them changed. */
  private playPrice() {
    if (!this.card) return;
    const key = `${this.card.id}|${this.finish}`;
    if (key === this.lastSound) return;
    this.lastSound = key;
    const card = this.card;
    const finish = this.finish;
    const play = (ck: number | null | undefined) => {
      const tier = playForCard(card, finish, this.sites, ck);
      if (tier === 'jackpot') {
        requestAnimationFrame(() => {
          const img = this.el.querySelector('.card-img img');
          if (img) sparkleBurst(img.getBoundingClientRect());
        });
      }
    };
    const cached = this.dailyCache.get(key);
    if (cached || soundPrice(card, finish, this.sites) || !this.sites.includes('cardkingdom')) return play(cached?.cardkingdom);
    // Only Card Kingdom can give the price: wait for the card's daily row (one small shard, cached afterwards).
    void priceRow(card.id).then((row) => {
      if (this.lastSound === key && this.isOpen) play(rowPrices(row, finish).cardkingdom);
    });
  }

  /** The card's prices in the daily MTGJSON extract; loads lazily, re-renders when they arrive. */
  private daily(card: ScryCard): DailyPrice | undefined {
    const k = `${card.id}|${this.finish}`;
    if (this.dailyCache.has(k)) return this.dailyCache.get(k);
    if (!this.dailyPending.has(k)) {
      this.dailyPending.add(k);
      const finish = this.finish;
      priceRow(card.id).then((row) => {
        this.dailyPending.delete(k);
        this.dailyCache.set(k, rowPrices(row, finish));
        const typing = this.el.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT';
        if (this.isOpen && this.card?.id === card.id && !typing) this.render();
      });
    }
    return undefined;
  }

  /** Card Kingdom row: retail price and the page of this printing + finish (its buylist shows in the inventory). */
  private ckLine(card: ScryCard) {
    const v = this.daily(card);
    return priceLine('cardkingdom', v ? v.cardkingdom : undefined, v ? (v.ckLink ?? searchLink('cardkingdom', card.name)) : null);
  }

  private debugView() {
    const r = this.rec;
    const p = r.parsed;
    return h(
      'details',
      { class: 'debug', open: this.editing || r.status !== 'matched' },
      h('summary', {}, `OCR · ${r.ms} ms · read: ${p.setCode ?? '?'} #${p.collectorNumber ?? '?'} ${p.lang ?? ''} ${p.foil === undefined ? '' : p.foil ? '★' : '•'}`),
      h('img', { class: 'crop', src: r.crops.collectorOcr, alt: 'collector crop' }),
      ...r.ocr.collector.map((o) => h('pre', {}, `[${o.pass}] ${o.text || '∅'}`)),
      r.crops.title ? h('img', { class: 'crop', src: r.crops.title, alt: 'title crop' }) : null,
      r.ocr.title ? h('pre', {}, `[title] ${r.ocr.title.text || '∅'} → ${r.ocr.titleQuery ?? ''}`) : null,
      h('pre', { class: 'log' }, r.log.join('\n')),
    );
  }

  // ---- editing --------------------------------------------------------------------------

  private openEditor() {
    if (!this.isOpen || this.editing) return;
    this.editing = true;
    // The editor answers the open question too (set / number / finish).
    this.asking = null;
    this.stopTimer();
    this.onInteract(true);
    this.el.classList.add('editing');
    this.render();
    this.el.querySelector('.editor')?.scrollIntoView({ block: 'end' });
  }

  private editor() {
    const c = this.card;
    const setIn = h('input', {
      class: 'set-in',
      value: c?.set.toUpperCase() ?? this.rec.parsed.setCode ?? '',
      autocapitalize: 'characters',
      autocomplete: 'off',
      spellcheck: false,
      placeholder: 'SET',
    });
    const numIn = h('input', {
      class: 'num-in',
      value: c?.collector_number ?? this.rec.parsed.collectorNumber ?? '',
      autocomplete: 'off',
      spellcheck: false,
      placeholder: '123',
    });
    const status = h('div', { class: 'edit-status muted' });
    let debounce = 0;
    let seq = 0;
    const refetch = (delay = 450) => {
      clearTimeout(debounce);
      debounce = window.setTimeout(async () => {
        const set = setIn.value.trim().toLowerCase();
        const num = numIn.value.trim().replace(/^0+(?=\d)/, '');
        if (!set || !num) return;
        const my = ++seq;
        status.textContent = 'Looking up…';
        try {
          const card = await cardBySetNumber(set, num);
          if (my !== seq) return;
          if (!card) {
            status.textContent = `No card ${set.toUpperCase()} #${num}`;
            return;
          }
          if (!card.finishes.includes(this.finish)) this.finish = finishFor(card, this.finish !== 'nonfoil');
          const focused = document.activeElement === numIn ? '.num-in' : '.set-in';
          this.applyCard(card, true);
          this.render();
          this.playPrice();
          (this.el.querySelector(focused) as HTMLInputElement | null)?.focus();
        } catch (e) {
          status.textContent = e instanceof Error ? e.message : String(e);
        }
      }, delay);
    };
    setIn.addEventListener('input', () => refetch());
    numIn.addEventListener('input', () => refetch());

    // The List reprints carry the original set code + a small planeswalker symbol, which OCR
    // reads as the original printing. Scryfall files them under "plst" as "SET-number".
    const onList = c?.set === 'plst';
    const listBtn = c
      ? h(
          'button',
          {
            class: `small ${onList ? 'on' : ''}`,
            title: 'Cards from The List have a small planeswalker symbol next to the set code',
            onclick: () => {
              if (onList) {
                const m = /^([A-Za-z0-9]+)-(.+)$/.exec(c.collector_number);
                if (!m) return;
                setIn.value = m[1].toUpperCase();
                numIn.value = m[2];
              } else {
                setIn.value = 'PLST';
                numIn.value = `${c.set.toUpperCase()}-${c.collector_number}`;
              }
              refetch(0);
            },
          },
          onList ? '✓ The List (tap for original)' : 'From The List?',
        )
      : null;

    const finishes = (c?.finishes ?? ['nonfoil', 'foil']) as Finish[];
    const finishBtns = h(
      'div',
      { class: 'segmented' },
      ...(['nonfoil', 'foil', 'etched'] as Finish[])
        .filter((f) => finishes.includes(f))
        .map((f) =>
          h(
            'button',
            {
              class: f === this.finish ? 'on' : '',
              onclick: () => {
                this.finish = f;
                this.applyCard(this.card, true);
                this.render();
                this.playPrice();
              },
            },
            f === 'nonfoil' ? 'Non-foil' : f === 'foil' ? 'Foil' : 'Etched',
          ),
        ),
    );

    return h(
      'div',
      { class: 'editor' },
      h('div', { class: 'row' }, h('label', {}, 'Set', setIn), h('label', {}, 'Number', numIn)),
      finishBtns,
      listBtn,
      status,
      h(
        'div',
        { class: 'row buttons' },
        h('button', { class: 'danger', onclick: () => this.finishReview(true) }, 'Discard'),
        h('button', { class: 'primary', onclick: () => this.finishReview(false) }, 'Done'),
      ),
    );
  }

  // ---- printing picker ------------------------------------------------------------------

  private renderPicker() {
    const list = this.rec.candidates ?? [];
    this.body.replaceChildren(
      h(
        'div',
        { class: 'picker' },
        h('div', { class: 'sheet-title' }, `Which printing of ${this.rec.card?.name ?? 'this card'}?`),
        h('p', { class: 'muted' }, 'Set code could not be read. Tap the matching printing.'),
        h(
          'div',
          { class: 'picker-grid' },
          ...list.map((c) =>
            h(
              'button',
              {
                class: 'pick',
                onclick: () => {
                  this.finish = finishFor(c, this.rec.parsed.foil);
                  this.applyCard(c, true);
                  this.entry.method = 'picked';
                  this.onInteract(false);
                  this.pop = true;
                  if (this.needsFoilAnswer(c)) return this.ask('foil');
                  this.render();
                  this.playPrice();
                  this.startTimer(800);
                },
              },
              h('img', { src: cardImage(c, 'small') ?? '', loading: 'lazy', alt: c.name }),
              h('span', {}, `${c.set.toUpperCase()} #${c.collector_number}`),
            ),
          ),
        ),
        this.showDebug ? this.debugView() : null,
        h(
          'div',
          { class: 'row buttons' },
          h('button', { class: 'danger', onclick: () => (this.onInteract(false), this.finishReview(true)) }, 'Discard'),
          h(
            'button',
            {
              onclick: () => {
                this.onInteract(false);
                this.openEditor();
              },
            },
            'Enter manually',
          ),
        ),
      ),
    );
  }
}
