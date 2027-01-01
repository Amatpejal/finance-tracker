/* Family Finance service worker: offline app shell + cached CDN libraries.
   Firestore / Firebase Auth traffic is never touched, so live sync is unaffected.
   Bump VERSION whenever you deploy a new index.html to force clients to refresh their cache. */
const VERSION = 'v2';
const SHELL = `fft-shell-${VERSION}`, LIBS = `fft-libs-${VERSION}`;
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-192.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];
const LIB_HOSTS = ['cdn.tailwindcss.com', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'www.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(SHELL_FILES.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('fft-') && k !== SHELL && k !== LIBS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Pages: network first (always the newest app), cached copy when offline
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { if (r && r.ok) { const cp = r.clone(); caches.open(SHELL).then(c => c.put('./index.html', cp)); } return r; })
      .catch(() => caches.match('./index.html').then(r => r || caches.match('./'))));
    return;
  }
  // Same-origin static files (icons, manifest): cache first, refresh in background
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r && r.ok) { const cp = r.clone(); caches.open(SHELL).then(c => c.put(req, cp)); } return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // CDN libraries and fonts: stale-while-revalidate (lets the app start with no internet)
  if (LIB_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(LIBS).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
  }
});

/* ---- Reminders (v2): the app saves today's urgent items to a small cache; this shows them even when the app is closed ---- */
async function remindCheck() {
  try {
    const c = await caches.open('fftdata-remind'), r = await c.match('reminders.json'); if (!r) return;
    const d = await r.json(), today = new Date().toISOString().slice(0, 10);
    const items = (d.items || []).filter(i => !(d.sent || []).includes(i.key)); if (!items.length) return;
    const wins = await self.clients.matchAll({ type: 'window' }); if (wins.some(w => w.visibilityState === 'visible')) return;
    await self.registration.showNotification('Family Finance · ' + items.length + (items.length === 1 ? ' reminder' : ' reminders'), { body: items.slice(0, 5).map(i => i.t).join('\n'), tag: 'fft-bg-' + today, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: './' } });
    d.sent = (d.sent || []).concat(items.map(i => i.key)); await c.put('reminders.json', new Response(JSON.stringify(d)));
  } catch (e) {}
}
self.addEventListener('periodicsync', e => { if (e.tag === 'fft-remind') e.waitUntil(remindCheck()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => ws.length ? ws[0].focus() : self.clients.openWindow((e.notification.data && e.notification.data.url) || './')));
});
