const CACHE_NAME = 'futures-kb-pwa-close-v7';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './lab.js',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS.map(path => new Request(new URL(path, self.registration.scope), { cache: "reload" }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const legacy = keys.includes('futures-kb-pwa-v3');
    const cache = await caches.open(CACHE_NAME);
    const snapshot = new URL('data/latest.json', self.registration.scope).href;
    const previous = await caches.match(snapshot);
    if (previous?.ok && (await previous.clone().json().catch(() => null))?.meta?.ratioBasis === 'fixed-close-v1') {
      await cache.put(snapshot, previous);
    }
    await Promise.all(keys.filter(k => k.startsWith('futures-kb-pwa-') && k !== CACHE_NAME)
      .map(k => caches.delete(k)));
    await self.clients.claim();
    // Migrate read-only views that still expect the legacy JSON schema. Never reload editors.
    if (legacy) {
      const pages = await self.clients.matchAll({type: 'window'});
      await Promise.allSettled(pages.filter(page => page.url.startsWith(self.registration.scope)
        && ['', '#overview', '#ratios', '#cycle159'].includes(new URL(page.url).hash))
        .map(page => page.navigate(page.url)));
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Network-first for data/*.json so daily auto-updates show immediately when online
  if (url.pathname.includes('/data/')) {
    event.respondWith(
      fetch(req)
        .then(async (res) => {
          if (!res.ok) throw Error('HTTP '+res.status);
          if (url.pathname.endsWith('/latest.json')) {
            const snapshot = await res.clone().json();
            if (snapshot.meta?.ratioBasis !== 'fixed-close-v1') return res;
          }
          await (await caches.open(CACHE_NAME)).put(req, res.clone()).catch(()=>{});
          return res;
        })
        .catch(async () => (await caches.match(req)) || Response.error())
    );
    return;
  }

  // Cache-first for app shell assets
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      });
    })
  );
});
