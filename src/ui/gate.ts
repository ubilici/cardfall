import { h, clear } from './dom';

/**
 * Start-screen gate: Cardfall is a phone app. On a computer it says so and shows a QR code of this
 * page; in iPhone/iPad Safari (not yet on the Home Screen) it first suggests adding it there, which
 * runs it full screen without browser bars. Both can be skipped.
 */

export type Device = 'ios' | 'android' | 'mobile' | 'desktop';

export function detectDevice(nav: Navigator = navigator, coarse = matchMedia('(pointer: coarse)').matches): Device {
  const ua = nav.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away.
  if (/iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Mobi|Mobile/.test(ua) || (coarse && nav.maxTouchPoints > 0)) return 'mobile';
  return 'desktop';
}

export function isStandalone(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
  );
}

const SKIP_DESKTOP = 'cardfall.gate.desktop';

/** Which gate to show first, or null to go straight to "Start camera". */
export function gateFor(device: Device, standalone: boolean, search = location.search): 'desktop' | 'install' | null {
  if (new URLSearchParams(search).has('nogate')) return null;
  if (device === 'desktop') {
    try {
      if (localStorage.getItem(SKIP_DESKTOP) === '1') return null;
    } catch {
      /* storage blocked: show the gate */
    }
    return 'desktop';
  }
  if (device === 'ios' && !standalone) return 'install';
  return null;
}

/** Renders the gate into `box`; `onContinue` hides it and shows the normal start screen. */
export function showGate(box: HTMLElement, main: HTMLElement, kind: 'desktop' | 'install') {
  clear(box);
  const done = () => {
    box.hidden = true;
    main.hidden = false;
  };
  box.hidden = false;
  main.hidden = true;
  if (kind === 'desktop') {
    const url = `${location.origin}${location.pathname}`;
    const qr = h('div', { class: 'gate-qr', 'aria-label': 'QR code of this page' });
    box.append(
      h('p', { class: 'gate-title' }, 'Cardfall is a phone app'),
      h('p', { class: 'muted' }, 'It scans cards with the phone camera on a drop stand. Scan this code with your phone to open it there.'),
      qr,
      h('p', { class: 'gate-url' }, url),
      h(
        'button',
        {
          class: 'link',
          onclick: () => {
            try {
              localStorage.setItem(SKIP_DESKTOP, '1');
            } catch {
              /* fine: continue for this visit only */
            }
            done();
          },
        },
        'Continue on this computer anyway',
      ),
    );
    // The QR encoder is only needed here, so desktop visitors alone download it.
    void import('qrcode-generator').then(({ default: qrcode }) => {
      const code = qrcode(0, 'M');
      code.addData(url);
      code.make();
      qr.innerHTML = code.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    });
  } else {
    box.append(
      h('p', { class: 'gate-title' }, 'Add Cardfall to your Home Screen'),
      h('p', { class: 'muted' }, 'Opened from the Home Screen it runs full screen, without browser bars, and works offline.'),
      h(
        'ol',
        { class: 'gate-steps' },
        h('li', {}, 'Tap the ', h('b', {}, 'Share'), ' button (iOS 26: tap ', h('b', {}, '⋯'), ' first, then ', h('b', {}, 'Share'), ').'),
        h('li', {}, 'Choose ', h('b', {}, 'Add to Home Screen'), ' and keep ', h('b', {}, 'Open as Web App'), ' on.'),
        h('li', {}, 'Open Cardfall from the Home Screen icon.'),
      ),
      h('p', { class: 'muted small' }, 'Cards saved in the browser stay there: move them with Inventory → ⋯ → Backup.'),
      h('button', { class: 'link', onclick: done }, 'Continue in the browser'),
    );
  }
}
