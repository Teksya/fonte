// Rest notifications by Web Push: the server sends them at the end of the rest, so they arrive even with the phone
// locked or the app in the background (iPhone: app installed on the home screen, iOS 16.4+).
import webpush from 'web-push';
import { uid } from './context.ts';
import { db } from './database.ts';
import { now } from './gym.ts';

const publicKey = () => process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
export const pushConfigured = () => Boolean(publicKey() && process.env.VAPID_PRIVATE_KEY?.trim());
export const vapidPublicKey = publicKey;

let configured = false;
function setup(): boolean {
    if (configured) return true;
    if (!pushConfigured()) return false;
    const subject = (process.env.APP_URL ?? '').startsWith('https://') ? process.env.APP_URL! : 'https://muscu.invalid';
    webpush.setVapidDetails(subject, publicKey(), process.env.VAPID_PRIVATE_KEY!.trim());
    configured = true;
    return true;
}

type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };

export async function saveSubscription(sub: unknown): Promise<boolean> {
    const s = sub as Subscription;
    if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') return false;
    await db('push_subscriptions').insert({ user_id: uid(), endpoint: s.endpoint, keys: JSON.stringify({ p256dh: s.keys.p256dh, auth: s.keys.auth }), created_at: now() })
        .onConflict('endpoint').merge(['user_id', 'keys']);
    return true;
}

export async function deleteSubscription(endpoint: unknown): Promise<void> {
    if (typeof endpoint === 'string') await db('push_subscriptions').where({ user_id: uid(), endpoint }).delete();
}

export async function hasSubscription(userId: number = uid()): Promise<boolean> {
    return Boolean(await db('push_subscriptions').where('user_id', userId).first('id'));
}

/** Sends a notification to every device of a user; forgets the devices that unsubscribed. */
export async function sendPush(userId: number, payload: { title: string; body: string; url?: string }): Promise<number> {
    if (!setup()) return 0;
    const rows: any[] = await db('push_subscriptions').where('user_id', userId);
    let sent = 0;
    for (const row of rows) {
        try {
            await webpush.sendNotification({ endpoint: row.endpoint, keys: JSON.parse(row.keys) }, JSON.stringify(payload), { TTL: 120, urgency: 'high' });
            sent++;
        } catch (error: any) {
            if (error?.statusCode === 404 || error?.statusCode === 410) await db('push_subscriptions').where('id', row.id).delete();
            else console.error('Notification impossible :', error?.statusCode ?? error);
        }
    }
    return sent;
}

// ---------- End of rest ----------

const timers = new Map<number, NodeJS.Timeout>();

/** Schedules the "rest is over" notification of a user (replaces the previous one). */
export function scheduleRestPush(userId: number, at: number, next: string | null): void {
    cancelRestPush(userId);
    const delay = at - Date.now();
    if (delay <= 0 || delay > 15 * 60_000) return;
    timers.set(userId, setTimeout(() => {
        timers.delete(userId);
        void sendPush(userId, { title: 'C’est reparti', body: next ? `Ensuite : ${next}` : 'Ton repos est terminé.', url: '/app/seance' });
    }, delay));
}

export function cancelRestPush(userId: number): void {
    const timer = timers.get(userId);
    if (timer) clearTimeout(timer);
    timers.delete(userId);
}
