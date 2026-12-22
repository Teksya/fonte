// Access to the AI, which runs on the owner's API key: an account without it asks, the administrators are notified
// (bell), and the account is notified once an administrator gives it.
import { knexNotificationStore, Notification } from '@navette-js/panels';
import { uid } from './context.ts';
import { db } from './database.ts';
import { now } from './gym.ts';

/** Database notifications of the panel (the bell), also used outside a request. */
export const notificationStore = knexNotificationStore((table: string) => db(table));

/** When the current account asked for the AI, or null. */
export async function aiRequestedAt(userId: number = uid()): Promise<string | null> {
    return (await db('users').where('id', userId).first('ai_requested_at'))?.ai_requested_at ?? null;
}

/** Records the request of the current account and notifies every administrator. Returns false when there was nothing to ask. */
export async function requestAiAccess(): Promise<boolean> {
    const userId = uid();
    const user = await db('users').where('id', userId).first('name', 'email', 'role', 'ai_allowed', 'ai_requested_at');
    if (!user || user.role === 'admin' || user.ai_allowed || user.ai_requested_at) return false;
    await db('users').where('id', userId).update({ ai_requested_at: now() });
    await notifyAdmins('Demande d\'accès au coach IA', `${user.name} (${user.email}) demande à utiliser le coach IA.`, 'o-sparkles');
    return true;
}

/** A notification (bell) to every administrator, leading to the Comptes page. */
export async function notifyAdmins(title: string, body: string, icon = 'o-envelope'): Promise<void> {
    const admins: number[] = await db('users').where('role', 'admin').pluck('id');
    for (const admin of admins) {
        await Notification.make().title(title).icon(icon).body(body)
            .actions([{ label: 'Voir les comptes', url: '/app/users', button: true, markAsRead: true }])
            .sendToDatabase(notificationStore, admin);
    }
}

/** Gives or takes back the AI (Comptes page). The pending request is closed either way; the account is told when it gets it. */
export async function setAiAccess(userId: number, allowed: boolean): Promise<void> {
    const before = await db('users').where('id', userId).first('ai_allowed');
    await db('users').where('id', userId).update({ ai_allowed: allowed, ai_requested_at: null });
    if (allowed && !before?.ai_allowed) {
        await Notification.make().success().title('Coach IA activé')
            .body('Tu peux maintenant utiliser le coach, les bilans de séance et le bilan du dimanche.')
            .actions([{ label: 'Ouvrir le coach', url: '/app/coach', button: true, markAsRead: true }])
            .sendToDatabase(notificationStore, userId);
    }
}
