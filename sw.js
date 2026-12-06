const CACHE = 'pantry-chef-v13';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'data/products.json', 'data/recipes.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', ...['lora-cyrillic-600-normal','lora-latin-600-normal','pt-sans-cyrillic-400-normal','pt-sans-latin-400-normal','pt-sans-cyrillic-700-normal','pt-sans-latin-700-normal'].map(n => `fonts/${n}.woff2`),
  ...Array.from({ length: 102 }, (_, i) => `img/r${String(i + 1).padStart(3, '0')}.jpg`)];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isData = new URL(req.url).pathname.includes('/data/') || new URL(req.url).pathname.includes('/img/');
  if (isData) {
    // данные: сначала сеть (свежая база), без сети — из кэша
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(CACHE).then(k => k.put(req, c)); return r; }).catch(() => caches.match(req)));
  } else {
    // оболочка: из кэша, параллельно обновляем
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => {
      const net = fetch(req).then(r => { const c = r.clone(); caches.open(CACHE).then(k => k.put(req, c)); return r; }).catch(() => hit || caches.match('index.html'));
      return hit || net;
    }));
  }
});
