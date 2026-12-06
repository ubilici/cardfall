// Store marks (design C: short marks in each store's colour) and "Go ↗" links to a card's page on a store.

import { formatMoney, SITES, type Site } from '../inventory';
import { cleanCardmarketLink } from '../prices';
import { h } from './dom';

export const SITE_NAME: Record<Site, string> = { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer', cardkingdom: 'Card Kingdom' };
const MARK: Record<Site, string> = { cardmarket: 'CM', tcgplayer: 'TCG', cardkingdom: 'CK' };

export const siteMark = (site: Site) => h('span', { class: `site-mark ${site}`, title: SITE_NAME[site] }, MARK[site]);

/** Opens the card's page on a store in a new tab; a disabled-looking placeholder while the link is unknown. */
export function goLink(site: Site, href: string | null | undefined) {
  if (href && site === 'cardmarket') href = cleanCardmarketLink(href);
  return href
    ? h('a', { class: `go ${site}`, href, target: '_blank', rel: 'noopener', title: `Open on ${SITE_NAME[site]}` }, 'Go ↗')
    : h('span', { class: 'go off' }, 'Go ↗');
}

/** One price row: mark · price · Go ↗. `value` undefined = still loading. */
export function priceLine(site: Site, value: number | null | undefined, href: string | null | undefined) {
  const currency = SITES.find((s) => s.id === site)!.currency;
  return h('div', { class: `price-line ${site}` }, siteMark(site), h('b', {}, value === undefined ? '…' : formatMoney(value, currency)), goLink(site, href));
}
