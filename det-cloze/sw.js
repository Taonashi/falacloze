const CACHE_NAME = 'det-cloze-v11-465606e9';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './manifest.json',
  './css/theme.css',
  './css/views.css',
  './js/fsrs.js',
  './js/storage.js',
  './js/grading.js',
  './js/audio.js',
  './js/analytics.js',
  './js/study.js',
  './js/settings.js',
  './js/main.js'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('det-cloze-') && k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  const lower = url.pathname.toLowerCase();
  if (lower.endsWith('/manifest.json') || lower === 'manifest.json') {
    e.respondWith(
      fetch(e.request, { cache: 'no-store' }).then(res => {
        if (res && res.ok) {
          const cp = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(e.request, cp)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(e.request).then(cached => cached || caches.match(e.request, { ignoreSearch: true })))
    );
    return;
  }

  if (lower.endsWith('.html') || lower.endsWith('.css') || lower.endsWith('.js') || lower.endsWith('.json') || lower.endsWith('/')) {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' }).then(res => {
        if (res && res.ok) {
          const cp = res.clone();
          caches.open(CACHE_NAME).then(cache =>
            cache.keys().then(keys =>
              Promise.all(keys.map(k => {
                try {
                  const ku = new URL(k.url);
                  if (ku.pathname === url.pathname && k.url !== e.request.url) return cache.delete(k);
                } catch (_) {}
                return null;
              }))
            ).then(() => cache.put(e.request, cp))
          ).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(e.request).then(cached => cached || caches.match(e.request, { ignoreSearch: true })))
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request))
  );
});
