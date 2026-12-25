/* sw.js: makes the app work offline.
   Every file is saved on first visit. When you change any file, bump CACHE below
   (for example 'pia-v1.1.2') so phones and tablets fetch the new version. */
const CACHE = 'pia-v1.1.1';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/audio.js',
  'js/audio-check.js',
  'js/coach.js',
  'js/config.js',
  'js/engine.js',
  'js/fingering.js',
  'js/input.js',
  'js/keyboard.js',
  'js/mic.js',
  'js/mic-check.js',
  'js/midi-import.js',
  'js/music.js',
  'js/practice.js',
  'js/screens-a.js',
  'js/screens-b.js',
  'js/songs.js',
  'js/stage.js',
  'js/store.js',
  'js/ui.js',
  'js/util.js',
  'fonts/lexend.woff2',
  'fonts/newsreader-italic.woff2',
  'fonts/newsreader.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('pia-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Saved copy first (fast, works offline), then quietly refresh it from the network. */
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch other sites, such as api.anthropic.com
  const key = req.mode === 'navigate' ? 'index.html' : req;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(key);
      const fresh = fetch(req)
        .then((res) => { if (res && res.ok && res.type === 'basic') cache.put(key, res.clone()); return res; })
        .catch(() => null);
      if (hit) { e.waitUntil(fresh); return hit; }
      return (await fresh) || Response.error();
    })
  );
});
