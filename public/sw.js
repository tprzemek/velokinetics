const APP_CACHE = 'velokinetics-app-v1';
const MODEL_CACHE = 'velokinetics-models-v1';
const ACTIVE_CACHES = new Set([APP_CACHE, MODEL_CACHE]);

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

const MODEL_ASSET_RE = /\.(wasm|task|tflite)$/i;

function isMediaPipeModelOrWasm(url) {
  if (url.origin === self.location.origin) {
    return url.pathname.includes('/wasm/') || MODEL_ASSET_RE.test(url.pathname);
  }
  if (
    url.hostname === 'storage.googleapis.com' &&
    url.pathname.startsWith('/mediapipe-models/')
  ) {
    return true;
  }
  if (
    url.hostname === 'cdn.jsdelivr.net' &&
    url.pathname.startsWith('/npm/@mediapipe/')
  ) {
    return true;
  }
  return false;
}

function scopeUrl(relativePath) {
  return new URL(relativePath, self.registration.scope).toString();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(APP_SHELL.map(scopeUrl)))
      .catch(() => {
        // Non-fatal: app still installs if an individual asset fails during install
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Bypass non-GET requests and HTTP Range requests (video scrubbing)
  if (request.method !== 'GET' || request.headers.has('range')) {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // 1. MediaPipe WASM & .task/.tflite models -> cache-first in persistent MODEL_CACHE
  if (isMediaPipeModelOrWasm(url)) {
    event.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (response.status === 200) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  // 2. HTML navigations -> network-first with offline fallback to cached ./index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.status === 200) {
            const copy = response.clone();
            caches.open(APP_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(APP_CACHE);
          return (
            (await cache.match(request)) ||
            (await cache.match(scopeUrl('./index.html'))) ||
            (await cache.match(scopeUrl('./'))) ||
            new Response('Offline — VeloKinetics app shell not yet cached.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // 3. Same-origin static assets (JS/CSS/SVG/PNG) -> cache-first + runtime cache
  event.respondWith(
    caches.open(APP_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      if (response.status === 200) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
  );
});
