// Cardfall service worker: makes the installed app open and scan offline.
//
//   page (HTML)          network-first (3 s), fallback cache  → new deploys arrive immediately
//   assets/*  (hashed)   cache-first                          → file names change with content
//   tesseract/<ver>/*    cache-first                          → version is in the path
//   prices/*             network-first, fallback cache        → daily data (v2, hist, ck)
//   icons, manifest      stale-while-revalidate
//   everything else      straight to the network (Scryfall API, card images)

const SHELL = 'cardfall-shell-v1';
const ASSETS = 'cardfall-assets-v1';
const OCR = 'cardfall-ocr-v1';
const DATA = 'cardfall-data-v1';
const KEEP = [SHELL, ASSETS, OCR, DATA];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['./', './manifest.webmanifest', './icon-192.png', './favicon-32.png']))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const scope = new URL(self.registration.scope);

async function networkFirst(req, cacheName, timeoutMs) {
  const cache = await caches.open(cacheName);
  try {
    const net = fetch(req);
    const res = await (timeoutMs ? Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]) : net);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: cacheName === DATA });
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirst(req, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    if (maxEntries) {
      // Old deploys' hashed files pile up: keep only the newest entries (keys are in insertion order).
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - maxEntries)).map((k) => cache.delete(k)));
    }
  }
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const update = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit ?? update;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);

  if (req.mode === 'navigate') {
    // Always serve the one page (keyed as "./"), freshest first.
    event.respondWith(
      networkFirst(req, SHELL, 3000).catch(async () => (await caches.open(SHELL)).match('./')),
    );
  } else if (path.startsWith('assets/')) {
    event.respondWith(cacheFirst(req, ASSETS, 30));
  } else if (path.startsWith('tesseract/')) {
    event.respondWith(cacheFirst(req, OCR));
  } else if (path.startsWith('prices/')) {
    event.respondWith(networkFirst(req, DATA));
  } else if (/\.(png|svg|webmanifest)$/.test(path)) {
    event.respondWith(staleWhileRevalidate(req, SHELL));
  }
});
