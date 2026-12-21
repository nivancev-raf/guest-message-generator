const CACHE_NAME = 'guest-message-generator-v26';
const urlsToCache = [
  './',
  './index.html',
  './manifest.json',
  './styles.css',
  './config.js',
  './utils.js',
  './templates.js',
  './auth.js',
  './google-login.js',
  './api.js',
  './pwa.js',
  './menu.js',
  './apartments.js',
  './editor.js',
  './profile.js',
  './subscription.js',
  './support.js',
  './app.js',
  './icon-192.png',
  './icon-512.png'
];

// Install event
self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function(cache) {
        return cache.addAll(urlsToCache);
      })
      .then(function() {
        return self.skipWaiting();
      })
  );
});

// Activate event - remove caches from older versions
self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys()
      .then(function(names) {
        return Promise.all(
          names
            .filter(function(name) { return name !== CACHE_NAME; })
            .map(function(name) { return caches.delete(name); })
        );
      })
      .then(function() {
        return self.clients.claim();
      })
  );
});

// Fetch event - network first for the app's own files, cache as offline fallback.
// Requests to other origins (Supabase API, CDN) are never cached here.
self.addEventListener('fetch', function(event) {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(function(response) {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(function(cache) {
            cache.put(event.request, copy);
          });
        }
        return response;
      })
      .catch(function() {
        return caches.match(event.request);
      })
  );
});
