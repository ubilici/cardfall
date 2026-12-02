import { h } from './dom';

/** Released version without the build suffix ("0.5.2+abc123" → "v0.5.2"). */
export const appVersion = () => `v${__APP_VERSION__.split('+')[0]}`;

/** "Developed by ugurhan · v0.5.2" with a link to the author's GitHub profile. */
export function creditLine(): HTMLElement {
  return h(
    'span',
    { class: 'credit-line' },
    'Developed by ',
    h('a', { href: 'https://github.com/ubilici', target: '_blank', rel: 'noopener' }, 'ugurhan'),
    ` · ${appVersion()}`,
  );
}
