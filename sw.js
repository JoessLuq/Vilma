/* Vilma — service worker
   Caches the game's static files so it works offline once loaded. */
// Bump this on every change to the game (each prompt/change = one version higher).
// The cache name is derived from it, so installed PWAs re-precache fresh copies instead of serving stale content forever.
const VERSION = 'v0.12';
const CACHE = 'vilma-' + VERSION;
const ASSETS = [
  './index.html',
  './planet.js',
  './three.min.js',
  './manifest.webmanifest',
  './planet-sphere-icon.svg',
  './planet-sphere-icon192.png',
  './planet-sphere-icon512.png',
  './planet-sphere-maskable192.png',
  './planet-sphere-maskable512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // cross-origin requests (e.g. the CountAPI access counter) go straight to the network
  if (url.origin !== self.location.origin) return;

  // page navigations: serve the cached shell so the game opens offline
  if (req.mode === 'navigate') {
    event.respondWith(caches.match('./index.html').then(r => r || fetch(req)));
    return;
  }

  // same-origin static assets: cache first, then network (and cache the fresh copy)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(req).then(resp => {
        if (resp && resp.ok && resp.type === 'basic') {
          const clone = resp.clone();
          caches.open(CACHE).then(cache => cache.put(req, clone));
        }
        return resp;
      }).catch(() => new Response('', { status: 404, statusText: 'Offline' }));
    })
  );
});
