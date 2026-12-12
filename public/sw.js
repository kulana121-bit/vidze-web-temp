// Caches the VidZe app shell so it installs as an app and opens instantly.
// Video/API data is never cached here — only same-origin shell files.
const CACHE = 'vidze-web-v12';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'favicon.svg',
  'icons/icon-192.png', 'icons/icon-512.png',
  'css/app.css?v=12',
  'js/app.js?v=12', 'js/api.js?v=12', 'js/ui.js?v=12', 'js/screens.js?v=12', 'js/player.js?v=12'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Network-first, bypassing HTTP cache for code/navigation so updates never serve stale JS.
  const fresh = e.request.mode === 'navigate' || /\.(?:html|js|css)$/.test(u.pathname);
  e.respondWith(fetch(e.request, fresh ? { cache: 'no-store' } : undefined).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
