const CACHE_PREFIX = 'textkit-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v2.2.0`;
const APP_SHELL = [
  './',
  './index.html',
  './css/tokens.css',
  './css/webp.css',
  './css/metadata-cleaner.css',
  './css/doc-md.css',
  './css/voc.css',
  './css/base.css',
  './css/text-tool.css',
  './css/updates.css',
  './css/settings.css',
  './css/dark.css',
  './css/themes.css',
  './js/theme-boot.js',
  './js/config.js',
  './js/changelog.js',
  './js/voc-config.js',
  './js/app.js',
  './js/pip-view.js',
  './js/voc.js',
  './js/webp-maker.js',
  './js/webp-animation.js',
  './js/webp-frame-utils.js',
  './js/metadata-cleaner.js',
  './js/image-cleaner-worker.js',
  './js/doc-md.js',
  './js/markdown.js',
  './js/text-utils.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') return caches.match('./index.html');
    return new Response('Textkit is offline and this asset is not cached.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(networkFirst(event.request));
});
