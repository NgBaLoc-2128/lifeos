const CACHE_NAME = 'lifeos-shell-v17';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './assets/icon.svg',
  './assets/intro-hand-day.webp',
  './assets/intro-hand-night.webp',
  './assets/note-board-day.jpg',
  './assets/note-board-night.jpg',
  './core/theme.css',
  './core/motion.css',
  './core/security.js',
  './core/icons.js',
  './core/goal-tracker.js',
  './core/storage.js',
  './core/welcome-intro.js',
  './core/calendar-widget.js',
  './core/note-attachments.js',
  './core/note-board.js',
  './core/google-calendar.js',
  './core/cloud-sync.js',
  './core/app.js',
  './vendor/firebase-sdk.js',
  './widgets/note.js',
  './widgets/todo.js',
  './widgets/counter.js',
  './widgets/links.js',
  './widgets/registry.js',
  './ai/gemini-agent.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('lifeos-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Only cache same-origin static app shell assets; never cache API/cross-origin/dynamic config data.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/google-calendar-config.json')) return;

  // Network-First so GitHub Pages updates appear immediately on load, with offline cache fallback.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
  );
});
