// Service Worker minimalista de la PWA compatible con subrutas (GitHub Pages).
// Regla estricta: nunca intercepta /api/ ni /ws/, ni cachea dominios externos ni audio.
const CACHE_NAME = 'transcriptor-shell-v3';
const BASE_URL = new URL('./', self.location.href);
const SHELL_ASSET_URLS = [
  '',
  'index.html',
  'manifest.webmanifest',
  'audio-worklet-processor.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
].map((rel) => new URL(rel, BASE_URL).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSET_URLS).catch(() => undefined)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/') || url.pathname.includes('/ws/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(new URL('index.html', BASE_URL).href)),
    );
    return;
  }

  // Estrategia network-first para asegurar que el procesador de audio y código actualizado carguen al instante
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse.ok && SHELL_ASSET_URLS.includes(url.href)) {
          const copy = networkResponse.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return networkResponse;
      })
      .catch(() => caches.match(request)),
  );
});
