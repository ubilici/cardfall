// Visual effects: shutter, card flight to the inventory counter, number tick-up, sparkle burst.
// All respect prefers-reduced-motion.

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Flash + two shutter blades closing and opening over the camera view. */
export function shutter() {
  const el = document.getElementById('shutter');
  const flash = document.getElementById('flash');
  for (const e of [el, flash]) {
    if (!e) continue;
    e.classList.remove('on');
    void e.offsetWidth;
    e.classList.add('on');
  }
}

/** Animates a copy of the card image from `from` into `target` (shrinking, slight spin). */
export function flyTo(src: string, from: DOMRect, target: HTMLElement): Promise<void> {
  const to = target.getBoundingClientRect();
  if (reducedMotion() || !from.width) return Promise.resolve();
  const img = document.createElement('img');
  img.src = src;
  img.className = 'fly-card';
  Object.assign(img.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(img);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const scale = Math.max(0.06, (to.height * 0.9) / from.height);
  const anim = img.animate(
    [
      { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.15 - 40}px) scale(${0.55 + scale * 0.2}) rotate(-8deg)`, opacity: 1, offset: 0.35 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(6deg)`, opacity: 0.3 },
    ],
    { duration: 560, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' },
  );
  return anim.finished.then(
    () => img.remove(),
    () => img.remove(),
  );
}

/** Short "received" pulse on an element. */
export function bump(el: HTMLElement) {
  if (reducedMotion()) return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
}

const ticking = new WeakMap<HTMLElement, number>();

/** Counts a number up/down in an element. */
export function tickNumber(el: HTMLElement, from: number, to: number, format: (v: number) => string, duration = 650) {
  cancelAnimationFrame(ticking.get(el) ?? 0);
  if (reducedMotion() || from === to) {
    el.textContent = format(to);
    return;
  }
  const t0 = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / duration);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = format(from + (to - from) * e);
    if (k < 1) ticking.set(el, requestAnimationFrame(step));
  };
  ticking.set(el, requestAnimationFrame(step));
}

/** Sparkles bursting from a rectangle (jackpot). */
export function sparkleBurst(rect: DOMRect, count = 26) {
  if (reducedMotion()) return;
  const colors = ['#ffd166', '#ff7eb3', '#7afcff', '#b388ff', '#ffffff'];
  for (let i = 0; i < count; i++) {
    const s = document.createElement('span');
    s.className = 'sparkle';
    const x = rect.left + rect.width * (0.2 + Math.random() * 0.6);
    const y = rect.top + rect.height * (0.25 + Math.random() * 0.5);
    s.style.left = `${x}px`;
    s.style.top = `${y}px`;
    s.style.background = colors[i % colors.length];
    const size = 5 + Math.random() * 7;
    s.style.width = s.style.height = `${size}px`;
    document.body.append(s);
    const a = Math.random() * Math.PI * 2;
    const d = 90 + Math.random() * 170;
    s.animate(
      [
        { transform: 'translate(-50%,-50%) scale(0) rotate(0deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(a) * d * 0.6}px), calc(-50% + ${Math.sin(a) * d * 0.6}px)) scale(1.2) rotate(90deg)`, opacity: 1, offset: 0.4 },
        { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d + 60}px)) scale(0.2) rotate(200deg)`, opacity: 0 },
      ],
      { duration: 900 + Math.random() * 500, delay: Math.random() * 150, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'forwards' },
    ).finished.then(
      () => s.remove(),
      () => s.remove(),
    );
  }
}
