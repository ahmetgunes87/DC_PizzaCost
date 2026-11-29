/* Maliyet Yönetimi — service worker.
 * Uygulama kabuğunu (HTML, JS, CSS, ikonlar) önbelleğe alır: zayıf bağlantıda da açılır.
 * API ve QR menü istekleri asla önbelleğe alınmaz (her zaman güncel veri). */
const CACHE = 'costapp-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/qr/')) return;
  // derlenmiş dosyalar (adında özet var): önce önbellek
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    })));
    return;
  }
  // sayfa: önce ağ (yeni sürüm hemen gelsin), bağlantı yoksa önbellek
  if (e.request.mode === 'navigate' || SHELL.includes(url.pathname)) {
    e.respondWith(fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request.mode === 'navigate' ? '/index.html' : e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request.mode === 'navigate' ? '/index.html' : e.request).then((r) => r || caches.match('/index.html'))));
  }
});
