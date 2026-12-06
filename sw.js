const CACHE = 'pantry-chef-v14';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'data/products.json', 'data/recipes.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', ...['lora-cyrillic-600-normal','lora-latin-600-normal','pt-sans-cyrillic-400-normal','pt-sans-latin-400-normal','pt-sans-cyrillic-700-normal','pt-sans-latin-700-normal'].map(n => `fonts/${n}.woff2`),
  ...["r001", "r002", "r003", "r004", "r005", "r006", "r007", "r008", "r009", "r010", "r011", "r012", "r013", "r014", "r015", "r016", "r017", "r018", "r019", "r020", "r021", "r022", "r023", "r024", "r025", "r026", "r027", "r028", "r029", "r030", "r031", "r032", "r033", "r034", "r035", "r036", "r037", "r038", "r039", "r040", "r041", "r042", "r043", "r044", "r045", "r046", "r047", "r048", "r049", "r050", "r051", "r052", "r053", "r054", "r055", "r056", "r057", "r058", "r059", "r060", "r061", "r062", "r063", "r064", "r065", "r066", "r067", "r068", "r069", "r070", "r071", "r072", "r073", "r074", "r075", "r076", "r077", "r078", "r079",  "r081", "r082", "r083", "r084", "r085", "r086", "r087", "r088", "r089", "r090", "r091", "r092", "r093", "r094", "r095", "r096", "r097", "r098", "r099", "r100", "r101", "r102", "r103", "r104", "r106", "r107", "r108", "r109", "r111", "r115", "r117", "r119", "r120", "r121", "r123", "r124", "r125", "r127", "r128", "r129", "r130", "r131"].map(n => `img/${n}.jpg`)];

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
