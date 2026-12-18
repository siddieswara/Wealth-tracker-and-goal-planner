// Offline support. The app files are cached so it opens without a connection.
// Online, it asks the network first (so a new version shows up), but gives up after
// 3 seconds and uses the saved copy, so a weak signal never leaves you on a blank screen.
// Only this app's own files are handled. GitHub sync and price lookups always go
// straight to the network and are never stored here.
const CACHE = 'wealth-v10';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'css/app.css', 'js/boot.js', 'js/calc.js', 'js/importers.js', 'js/prices.js', 'js/store.js', 'js/charts.js', 'js/app.js'];
// The PDF reader is large, so it is saved the first time it is used, not at install.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
function fromNetwork(req) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('slow')), 3000);
    fetch(req).then(r => {
      clearTimeout(t);
      if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      resolve(r);
    }, err => { clearTimeout(t); reject(err); });
  });
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fromNetwork(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })
      .then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : fetch(e.request))))
  );
});
