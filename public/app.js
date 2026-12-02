// Loaded on every page of the panel: service worker, offline snapshot, pending offline sets, network banner,
// and the helpers of the install hint and of the rest notifications (window.Muscu).
(() => {
    const SNAPSHOT = 'muscu:snapshot';
    const QUEUE = 'muscu:offline';
    const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };

    // ---------- Platform (for the install instructions) ----------
    const ua = navigator.userAgent;
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(ua);
    function platform() {
        if (isIOS) {
            const browser = /CriOS/.test(ua) ? 'chrome' : /FxiOS/.test(ua) ? 'firefox' : /EdgiOS/.test(ua) ? 'edge' : /OPiOS|GSA|FBAN|FBAV|Instagram/.test(ua) ? 'other' : 'safari';
            const version = Number((ua.match(/OS (\d+)_/) || [])[1] || 0);
            return { os: 'ios', browser, version };
        }
        if (isAndroid) {
            const browser = /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox/.test(ua) ? 'firefox' : /EdgA/.test(ua) ? 'edge' : /OPR|Opera/.test(ua) ? 'opera' : /Chrome/.test(ua) ? 'chrome' : 'other';
            return { os: 'android', browser };
        }
        const browser = /Edg\//.test(ua) ? 'edge' : /Firefox/.test(ua) ? 'firefox' : /Chrome/.test(ua) ? 'chrome' : /Safari/.test(ua) ? 'safari' : 'other';
        return { os: 'desktop', browser };
    }
    const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

    // Android / desktop Chrome and Edge: the browser's own install dialog, kept for the "Installer" button.
    let installEvent = null;
    window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installEvent = event; window.dispatchEvent(new Event('muscu:installable')); });
    window.addEventListener('appinstalled', () => { installEvent = null; window.dispatchEvent(new Event('muscu:installed')); });
    async function promptInstall() {
        if (!installEvent) return false;
        installEvent.prompt();
        const choice = await installEvent.userChoice;
        installEvent = null;
        return choice.outcome === 'accepted';
    }

    // ---------- Service worker ----------
    const ready = 'serviceWorker' in navigator
        ? navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).catch(() => null)
        : Promise.resolve(null);

    // ---------- Rest notifications (Web Push) ----------
    const b64ToBytes = (b64) => { const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
    const post = (url, body, method = 'POST') => fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Muscu': '1' }, body: JSON.stringify(body ?? {}) });
    function pushSupport() {
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
            // iPhone: Web Push only exists in the app installed on the home screen (iOS 16.4+).
            return isIOS && !isStandalone() ? 'install' : 'unsupported';
        }
        return Notification.permission; // default | granted | denied
    }
    async function pushSubscription() {
        const reg = await ready;
        return reg ? reg.pushManager.getSubscription() : null;
    }
    async function enablePush(publicKey) {
        const reg = await ready;
        if (!reg) throw new Error('Service worker indisponible');
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') return permission;
        const subscription = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
        const res = await post('/api/push/subscribe', subscription.toJSON());
        if (!res.ok) throw new Error('Abonnement refusé');
        return 'granted';
    }
    async function disablePush() {
        const subscription = await pushSubscription();
        if (subscription) {
            await post('/api/push/subscribe', { endpoint: subscription.endpoint }, 'DELETE');
            await subscription.unsubscribe();
        }
    }
    const testPush = () => post('/api/push/test', {});

    // ---------- Offline snapshot and pending sets ----------
    async function saveSnapshot() {
        try {
            const res = await fetch('/api/session', { credentials: 'same-origin', headers: { 'X-Muscu': '1' } });
            if (res.ok) localStorage.setItem(SNAPSHOT, JSON.stringify(await res.json()));
        } catch { /* offline */ }
    }
    async function flushQueue() {
        const queue = read(QUEUE, null);
        if (!queue || !navigator.onLine) return;
        const sets = Object.values(queue.sets ?? {});
        if (!queue.start && !sets.length && !queue.finish) { localStorage.removeItem(QUEUE); return; }
        try {
            const res = await post('/api/sync', { user: queue.user, start: queue.start, sets, finish: queue.finish });
            if (res.ok) {
                localStorage.removeItem(QUEUE);
                if (location.pathname.startsWith('/app/seance')) location.reload();
            }
        } catch { /* retried later */ }
    }

    // ---------- Network banner ----------
    function networkBanner() {
        let banner = document.getElementById('muscu-offline');
        if (navigator.onLine) { banner?.remove(); return; }
        if (banner) return;
        banner = document.createElement('div');
        banner.id = 'muscu-offline';
        banner.setAttribute('role', 'status');
        banner.style.cssText = 'position:fixed;left:.75rem;right:.75rem;bottom:calc(.75rem + env(safe-area-inset-bottom));z-index:60;padding:.75rem 1rem;border-radius:.9rem;background:#111827;color:#fff;border:1px solid #3b82f6;box-shadow:0 10px 30px rgb(0 0 0 / .35);font:600 .95rem/1.35 system-ui,sans-serif;display:flex;gap:.75rem;align-items:center;justify-content:space-between';
        const text = document.createElement('span');
        text.textContent = 'Plus de réseau. Tes séries restent sur le téléphone.';
        const link = document.createElement('a');
        link.href = '/offline.html';
        link.textContent = 'Continuer hors ligne';
        link.style.cssText = 'flex:none;padding:.5rem .8rem;border-radius:.6rem;background:#2563eb;color:#fff;text-decoration:none';
        banner.append(text, link);
        document.body.append(banner);
    }
    window.addEventListener('offline', networkBanner);
    window.addEventListener('online', () => { networkBanner(); void flushQueue().then(saveSnapshot); });

    // Time since the start of the workout (heading of the workout page), every second; same format as elapsedText() in Seance.ts.
    setInterval(() => {
        for (const el of document.querySelectorAll('[data-elapsed-since]')) {
            const ms = Math.max(0, Date.now() - Number(el.dataset.elapsedSince));
            const minutes = Math.floor(ms / 60000);
            el.textContent = minutes >= 60
                ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
                : `${minutes}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
        }
    }, 1000);

    window.Muscu = { platform, isStandalone, promptInstall, canPromptInstall: () => installEvent !== null, pushSupport, pushSubscription, enablePush, disablePush, testPush, saveSnapshot };

    const start = async () => {
        networkBanner();
        await flushQueue();
        await saveSnapshot();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else void start();
    // Livewire re-renders after each set: keep the snapshot fresh on the workout page.
    document.addEventListener('livewire:init', () => {
        window.Livewire?.hook?.('commit', ({ succeed }) => succeed(() => { if (location.pathname.startsWith('/app/seance')) setTimeout(saveSnapshot, 300); }));
    });
})();

// ---------- Sidebar on the phone ----------
// The sidebar's "open" state is kept in the browser: tapping a link left it open while the next page loaded, which then
// opened with the sidebar shown before closing it. It is closed as soon as a link of the sidebar is tapped.
document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('.nv-main-sidebar a[href]') : null;
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.target === '_blank' || link.getAttribute('href').startsWith('#')) return;
    const sidebar = window.Alpine?.store('sidebar');
    if (sidebar?.isMobile && sidebar.isOpen) sidebar.close();
}, true);
