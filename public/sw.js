const CACHE_NAME = 'futures-kb-pwa-close-v4';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('futures-kb-pwa-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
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
