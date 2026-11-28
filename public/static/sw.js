/* HexStream · service worker mínimo
   Cachea el shell para arranque offline. Nunca cachea el puente. */

const CACHE = 'hexstream-v1';
const SHELL = [
  '/',
  '/static/css/theme.css',
  '/static/css/components.css',
  '/static/js/app.js',
  '/static/js/ui.js',
  '/static/js/core/store.js',
  '/static/js/core/audio.js',
  '/static/js/core/queue.js',
  '/static/js/core/connector.js',
  '/static/manifest.webmanifest',
  '/static/brand/hexstream-mark.svg',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => undefined)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Nunca interceptar el puente local ni health checks
  if (url.pathname.startsWith('/health') || url.pathname.startsWith('/ws')) return;

  // Stale-while-revalidate para el shell
  event.respondWith(
    caches.match(req).then((hit) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => hit);
      return hit || fetchPromise;
    })
  );
});
