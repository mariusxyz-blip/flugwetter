// Startet die App auch ohne Netz. Mit Netz kommt immer die neueste Fassung vom Server.
const NAME = 'flugwetter-2.2', FILES = ['./', 'sprache.js', ...['', 'en/', 'it/', 'es/', 'fr/', 'pl/', 'cs/'].flatMap(l => [...(l ? ['html'] : []), 'logic', 'app', 'spende', 'web'].map(f => l + f + '.js')), 'leaflet/leaflet.js', 'leaflet/leaflet.css', 'manifest.webmanifest', 'symbol-180.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('flugwetter-') && n !== NAME).map(n => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // Wetter und Karte laufen direkt
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); caches.open(NAME).then(c => c.put(e.request, k)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
