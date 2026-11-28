// Per-account setup: each user starts with their own copy of the exercise catalog.
import { db } from './database.ts';

const ready = new Set<number>();

/** Copies the catalog template (exercises without owner) to a user who has no exercises yet. */
export async function ensureCatalog(userId: number): Promise<void> {
    if (ready.has(userId)) return;
    const has = await db('exercises').where('user_id', userId).first('id');
    if (!has) {
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const templates: any[] = await db('exercises').whereNull('user_id');
        if (templates.length) await db('exercises').insert(templates.map(({ id: _id, ...exercise }) => ({ ...exercise, user_id: userId, created_at: now, updated_at: now })));
    }
    ready.add(userId);
}
