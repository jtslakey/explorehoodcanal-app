 /* Explore Hood Canal app — offline support.
   Bump VERSION whenever index.html changes so phones pick up the new app. */
var VERSION = 'ehc-2026-12-31a';
var SHELL = VERSION + '-shell', DATA = 'ehc-data', MEDIA = 'ehc-media', TILES = 'ehc-tiles';
var SHELL_FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'];
var MAX_TILES = 2500;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) {
    return Promise.all(SHELL_FILES.map(function (u) { return c.add(new Request(u, {cache: 'reload'})).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return /-shell$/.test(k) && k !== SHELL; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function isImage(u) { return /images\.squarespace-cdn\.com|googleusercontent\.com\/d\//.test(u); }
function isTile(u) { return /tile\.openstreetmap\.org/.test(u); }
function isData(u) { return /\/data\.json(\?|$)/.test(u) || /script\.google(usercontent)?\.com|api\.open-meteo\.com|api\.tidesandcurrents\.noaa\.gov/.test(u); }
function isStatic(u) { return /unpkg\.com|cdnjs\.cloudflare\.com|fonts\.(googleapis|gstatic)\.com/.test(u); }

/* Fetch an image with CORS when the host allows it (smaller in storage), otherwise plainly */
function grab(u) {
  return fetch(u, {mode: 'cors', credentials: 'omit'}).catch(function () { return fetch(u, {mode: 'no-cors'}); });
}

function cacheFirst(req, name, fetcher) {
  return caches.open(name).then(function (c) {
    return c.match(req, {ignoreVary: true}).then(function (hit) {
      if (hit) return hit;
      return (fetcher ? fetcher(req.url) : fetch(req)).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()).catch(function () {});
        if (name === TILES) trim(c);
        return res;
      });
    });
  });
}
function networkFirst(req, name) {
  return caches.open(name).then(function (c) {
    return fetch(req).then(function (res) {
      if (res && res.ok) c.put(req, res.clone()).catch(function () {});
      return res;
    }).catch(function () { return c.match(req, {ignoreSearch: false}).then(function (hit) { return hit || Response.error(); }); });
  });
}
function staleWhileRevalidate(req) {
  return caches.open(SHELL).then(function (c) {
    return c.match(req, {ignoreSearch: true}).then(function (hit) {
      var net = fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(function (res) { if (res && res.ok) c.put(req, res.clone()); return res; }).catch(function () { return hit; });
      return hit || net;
    });
  });
}
var trimming = false;
function trim(c) {
  if (trimming) return; trimming = true;
  c.keys().then(function (keys) {
    var extra = keys.length - MAX_TILES;
    return Promise.all(keys.slice(0, Math.max(0, extra)).map(function (k) { return c.delete(k); }));
  }).then(function () { trimming = false; }, function () { trimming = false; });
}

self.addEventListener('fetch', function (e) {
  var req = e.request, u = req.url;
  if (req.method !== 'GET') return;
  if (new URL(u).pathname.indexOf('/fjord/') === 0) return; /* Tracing the Fjord reader runs on its own */
  if (/^\/switches(\.html)?$/.test(new URL(u).pathname)) return; /* home screen on/off page: always the live copy */
  if (new URL(u).pathname === '/thennow.html') return; /* Then & Now camera page runs on its own */
  if (new URL(u).pathname.indexOf('/audio/') === 0) return; /* audio stories: let the browser stream them (iPhone needs range requests) */
  if (req.mode === 'navigate') { e.respondWith(staleWhileRevalidate(new Request('index.html'))); return; }
  if (isData(u)) { e.respondWith(networkFirst(req, DATA)); return; }
  if (isImage(u)) { e.respondWith(cacheFirst(req, MEDIA, grab)); return; }
  if (isTile(u)) { e.respondWith(cacheFirst(req, TILES)); return; }
  if (isStatic(u)) { e.respondWith(cacheFirst(req, SHELL)); return; }
  if (new URL(u).origin === self.location.origin) { e.respondWith(staleWhileRevalidate(req)); return; }
});

/* "Save the guide for offline": the page sends every photo URL; save them a few at a time */
self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type !== 'warm' || !d.urls) return;
  var urls = Array.from(new Set(d.urls)), total = urls.length, done = 0, src = e.source;
  e.waitUntil(caches.open(MEDIA).then(function (c) {
    function next() {
      var u = urls.shift(); if (!u) return Promise.resolve();
      return c.match(u).then(function (hit) {
        return hit || grab(u).then(function (res) { if (res && (res.ok || res.type === 'opaque')) return c.put(u, res); });
      }).catch(function () {}).then(function () {
        done++;
        if (d.report && src && (done % 10 === 0 || done === total)) src.postMessage({type: 'warm-progress', done: done, total: total});
        return next();
      });
    }
    return Promise.all([next(), next(), next(), next(), next(), next()]);
  }));
});
