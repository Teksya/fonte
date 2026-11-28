// Service worker of Fonte: the offline workout page, the cache of static files, and the rest notifications.
const VERSION = 'fonte-v3';
const OFFLINE_FILES = ['/offline.html', '/offline.js', '/icons/icon-192.png', '/icons/apple-touch-icon.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(OFFLINE_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    // Pages: the network first; without network, the offline workout page.
    if (request.mode === 'navigate') {
        event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
        return;
    }
    // Files of the offline page: from the cache, refreshed in the background.
    if (OFFLINE_FILES.includes(url.pathname)) {
        event.respondWith(caches.open(VERSION).then(async (cache) => {
            const cached = await cache.match(request);
            const network = fetch(request).then((response) => { if (response.ok) cache.put(request, response.clone()); return response; }).catch(() => cached);
            return cached ?? network;
        }));
    }
});

// End of rest, sent by the server (Web Push), or by a page of the app.
self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = { title: event.data?.text() }; }
    event.waitUntil(self.registration.showNotification(data.title || 'C’est reparti !', {
        body: data.body || 'Ton repos est terminé.',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: 'rest',
        renotify: true,
        vibrate: [300, 120, 300],
        data: { url: data.url || '/app/seance' },
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const target = event.notification.data?.url || '/app/seance';
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
        const open = windows.find((w) => new URL(w.url).pathname.startsWith('/app'));
        if (open) { open.focus(); return open.navigate ? open.navigate(target) : null; }
        return self.clients.openWindow(target);
    }));
});
