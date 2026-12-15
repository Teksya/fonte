// Backups: a per-account JSON file (download / restore) and an automatic daily copy of the whole SQLite database.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { uid } from './context.ts';
import { db, mine } from './database.ts';
import { loadSettings } from './settings.ts';

const FORMAT = 'muscu-backup';
const VERSION = 1;
export const BACKUP_DIR = process.env.BACKUP_DIR ?? 'database/backups';

/** Tables saved in a personal backup, parents before children. Coach confirmations in progress are not saved. */
const TABLES = ['exercises', 'routines', 'routine_exercises', 'workouts', 'workout_sets', 'body_metrics', 'coach_messages', 'coach_profile', 'weekly_reviews', 'my_foods', 'recipes', 'recipe_items', 'food_entries'] as const;
/** Settings restored from a backup (the calendar link stays the current one, so subscribed calendars keep working). */
const SETTINGS = ['ai_enabled', 'schedule', 'protein_goal', 'profile', 'onboarded', 'dashboard', 'nutrition', 'meal_plan'];

export type Backup = { format: typeof FORMAT; version: number; created_at: string; tables: Record<string, Record<string, unknown>[]> };

/** Everything the current user owns, as a JSON-ready object (without the user_id, so it can be restored in any account). */
export async function exportBackup(): Promise<Backup> {
    const tables: Backup['tables'] = {};
    for (const table of TABLES) {
        tables[table] = ((await mine(table)) as Record<string, unknown>[]).map(({ user_id, ...row }) => row);
    }
    tables.user_settings = ((await mine('user_settings').whereIn('key', SETTINGS)) as Record<string, unknown>[]).map(({ user_id, ...row }) => row);
    return { format: FORMAT, version: VERSION, created_at: new Date().toISOString(), tables };
}

export function parseBackup(text: string): Backup {
    let data: any;
    try { data = JSON.parse(text.replace(/^﻿/, '')); } catch { throw new Error('Ce fichier n\'est pas une sauvegarde Fonte (JSON illisible).'); }
    if (data?.format !== FORMAT || typeof data.tables !== 'object') throw new Error('Ce fichier n\'est pas une sauvegarde Fonte.');
    if (data.version > VERSION) throw new Error('Sauvegarde faite par une version plus récente de Muscu.');
    for (const table of TABLES) if (data.tables[table] !== undefined && !Array.isArray(data.tables[table])) throw new Error(`Sauvegarde abîmée (${table}).`);
    return data as Backup;
}

/** Replaces all the current user's data with a backup. A copy of the data being replaced is kept on the server first. */
export async function restoreBackup(backup: Backup): Promise<{ workouts: number; sets: number; routines: number; exercises: number; safetyCopy: string }> {
    const userId = uid();
    mkdirSync(BACKUP_DIR, { recursive: true });
    const safetyCopy = join(BACKUP_DIR, `user-${userId}-before-restore-${stamp()}.json`);
    writeFileSync(safetyCopy, JSON.stringify(await exportBackup()));

    // Photos are files on this server: a backup may only point to photos this account already owns.
    const ownPhotos = new Set((await mine('body_metrics').whereNotNull('photo').pluck('photo')) as string[]);
    const t = backup.tables;
    const rows = (table: string) => (t[table] ?? []) as Record<string, any>[];
    const clean = (row: Record<string, any>) => { const { id, user_id, ...rest } = row; return { ...rest, user_id: userId }; };
    const insertId = async (trx: any, table: string, row: Record<string, any>) => {
        const [id] = await trx(table).insert(row);
        return Number(typeof id === 'object' ? id.id : id);
    };

    await db.transaction(async (trx) => {
        for (const table of [...TABLES].reverse()) await trx(table).where('user_id', userId).delete();
        await trx('coach_actions').where('user_id', userId).delete();
        await trx('user_settings').where('user_id', userId).whereIn('key', SETTINGS).delete();

        const exercises = new Map<number, number>(), routines = new Map<number, number>(), workouts = new Map<number, number>();
        for (const row of rows('exercises')) exercises.set(row.id, await insertId(trx, 'exercises', clean(row)));
        for (const row of rows('routines')) routines.set(row.id, await insertId(trx, 'routines', clean(row)));
        for (const row of rows('routine_exercises')) {
            if (!routines.has(row.routine_id) || !exercises.has(row.exercise_id)) continue;
            await trx('routine_exercises').insert({ ...clean(row), routine_id: routines.get(row.routine_id), exercise_id: exercises.get(row.exercise_id) });
        }
        for (const row of rows('workouts')) {
            let plan = row.plan;
            try {
                plan = JSON.stringify((JSON.parse(row.plan ?? '[]') as any[]).filter((p) => exercises.has(p.exercise_id)).map((p) => ({ ...p, exercise_id: exercises.get(p.exercise_id) })));
            } catch { plan = '[]'; }
            workouts.set(row.id, await insertId(trx, 'workouts', { ...clean(row), routine_id: row.routine_id ? routines.get(row.routine_id) ?? null : null, plan }));
        }
        for (const row of rows('workout_sets')) {
            if (!workouts.has(row.workout_id) || !exercises.has(row.exercise_id)) continue;
            await trx('workout_sets').insert({ ...clean(row), workout_id: workouts.get(row.workout_id), exercise_id: exercises.get(row.exercise_id) });
        }
        for (const row of rows('body_metrics')) await trx('body_metrics').insert({ ...clean(row), photo: row.photo && ownPhotos.has(row.photo) ? row.photo : null });
        // Own foods and recipes: new ids, and the references to them ("mine:4", "recipe:2") follow.
        const myFoods = new Map<number, number>(), recipes = new Map<number, number>();
        for (const row of rows('my_foods')) myFoods.set(row.id, await insertId(trx, 'my_foods', clean(row)));
        for (const row of rows('recipes')) recipes.set(row.id, await insertId(trx, 'recipes', clean(row)));
        const ref = (value: unknown): string | null => {
            const [kind, id] = String(value ?? '').split(':');
            if (kind === 'ciqual') return String(value);
            if (kind === 'mine' && myFoods.has(Number(id))) return `mine:${myFoods.get(Number(id))}`;
            if (kind === 'recipe' && recipes.has(Number(id))) return `recipe:${recipes.get(Number(id))}`;
            return null;
        };
        for (const row of rows('recipe_items')) {
            if (!recipes.has(row.recipe_id)) continue;
            await trx('recipe_items').insert({ ...clean(row), recipe_id: recipes.get(row.recipe_id), food_ref: ref(row.food_ref) ?? String(row.food_ref ?? 'inconnu') });
        }
        for (const row of rows('food_entries')) await trx('food_entries').insert({ ...clean(row), ...(row.food_ref !== undefined ? { food_ref: ref(row.food_ref) } : {}) });
        for (const row of rows('coach_messages')) await trx('coach_messages').insert(clean(row));
        // Backups made before the food log: their protein entries become food entries.
        for (const row of rows('protein_entries')) await trx('food_entries').insert({ user_id: userId, date: row.date, label: row.label || 'Protéines', protein: row.grams, created_at: row.created_at });
        for (const table of ['coach_profile', 'weekly_reviews'] as const) for (const row of rows(table)) await trx(table).insert(clean(row));
        for (const row of rows('user_settings')) if (SETTINGS.includes(row.key)) await trx('user_settings').insert(clean(row));
    });
    await loadSettings(userId, true);
    return { workouts: rows('workouts').length, sets: rows('workout_sets').length, routines: rows('routines').length, exercises: rows('exercises').length, safetyCopy };
}

/** What the "Mes données" page (and the iPhone app) tells after a restore. */
export function restoreSummary(r: { workouts: number; sets: number; routines: number; exercises: number }): { title: string; body: string } {
    return { title: 'Sauvegarde restaurée', body: `${r.workouts} séance(s), ${r.sets} série(s), ${r.routines} séance(s) type, ${r.exercises} exercice(s).` };
}

// ---------- Automatic copy of the whole database ----------

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/** Copies the SQLite database to `database/backups/auto-YYYYMMDD.sqlite` (once a day) and keeps the last `keep` copies. */
export async function dailyDatabaseBackup(keep = Number(process.env.BACKUP_KEEP_DAYS ?? 14)): Promise<string | null> {
    if ((process.env.DB_CONNECTION ?? 'sqlite') !== 'sqlite') return null;
    mkdirSync(BACKUP_DIR, { recursive: true });
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const file = join(BACKUP_DIR, `auto-${day}.sqlite`);
    const existing = readdirSync(BACKUP_DIR).filter((name) => /^auto-\d{8}\.sqlite$/.test(name)).sort();
    if (!existing.includes(`auto-${day}.sqlite`)) {
        await db.raw('VACUUM INTO ?', [file.replace(/\\/g, '/')]);
        existing.push(`auto-${day}.sqlite`);
    }
    for (const old of existing.slice(0, Math.max(0, existing.length - keep))) rmSync(join(BACKUP_DIR, old), { force: true });
    return file;
}

/** Runs the daily copy at start-up, then every hour (a new file only once per day). */
export function scheduleDatabaseBackups(): void {
    const run = () => dailyDatabaseBackup().catch((error) => console.error('Sauvegarde automatique impossible :', error));
    run();
    setInterval(run, 60 * 60 * 1000).unref();
}
