// Deleting an account and everything that belongs to it (right to erasure): every row carrying its user_id, its
// notifications, its progress photos (files) and the account itself.
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BACKUP_DIR } from './backup.ts';
import { db } from './database.ts';
import { photos } from './photos.ts';
import { forgetSettings } from './settings.ts';
import { deleteAvatar, getPublicProfile } from './publicProfile.ts';

/** Every table holding personal data, children before parents. A test checks that no table with a user_id is missing. */
export const USER_TABLES = [
    'workout_sets', 'routine_exercises', 'workouts', 'routines', 'exercises', 'body_metrics',
    'coach_messages', 'coach_actions', 'coach_profile', 'weekly_reviews', 'user_settings', 'ai_usage',
    'push_subscriptions', 'protein_entries', 'food_entries', 'recipe_items', 'recipes', 'my_foods', 'security_keys',
    // Last: deleting the rows above notes their deletion for the phone (src/sync.ts).
    'api_tokens', 'sync_deletions',
] as const;

/** Why the account cannot be deleted, or null. The last administrator stays: nobody could manage the accounts anymore. */
export async function deletionBlocker(userId: number): Promise<string | null> {
    const user = await db('users').where('id', userId).first('role');
    if (!user) return 'Compte introuvable.';
    if (user.role === 'admin' && !(await db('users').where('role', 'admin').whereNull('suspended_at').whereNot('id', userId).first('id'))) {
        return 'Tu es le seul administrateur : donne ce rôle à un autre compte avant de supprimer le tien.';
    }
    return null;
}

export async function deleteAccount(userId: number): Promise<void> {
    const blocker = await deletionBlocker(userId);
    if (blocker) throw new Error(blocker);
    const files: string[] = await db('body_metrics').where('user_id', userId).whereNotNull('photo').pluck('photo');
    const avatar = (await getPublicProfile(userId)).avatar;
    await db.transaction(async (trx) => {
        for (const table of USER_TABLES) await trx(table).where('user_id', userId).delete();
        await trx('notifications').where('notifiable_id', userId).delete();
        // Reports about the account go with what they were about; its own reports stay, without its name.
        await trx('reports').where('target_user_id', userId).delete();
        await trx('reports').where('reporter_user_id', userId).update({ reporter_user_id: null });
        await trx('users').where('id', userId).delete();
    });
    for (const file of files) {
        try { photos.delete(file); } catch (error) { console.error('Photo non supprimée :', file, error); }
    }
    if (avatar) deleteAvatar(avatar);
    // Copies of the account made before a restore (src/backup.ts) go with it.
    try {
        for (const file of readdirSync(BACKUP_DIR)) if (file.startsWith(`user-${userId}-`)) rmSync(join(BACKUP_DIR, file), { force: true });
    } catch { /* no backup folder */ }
    forgetSettings(userId);
}
