// Database connection and migrations.
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createConnection, sqlite, type Knex } from '@navette-js/database';
import { uid } from './context.ts';

function connect(): Knex {
    const connection = process.env.DB_CONNECTION ?? 'sqlite';
    if (connection === 'sqlite') {
        const file = process.env.DB_DATABASE ?? 'database/database.sqlite';
        mkdirSync(dirname(file), { recursive: true });
        return sqlite(file);
    }
    return createConnection({ client: connection === 'mysql' ? 'mysql2' : 'pg', connection: process.env.DATABASE_URL });
}

export const db = connect();

/** Runs the migrations of `src/migrations` that have not run yet, in file name order. Called when the server starts. */
export async function migrate(): Promise<string[]> {
    if (!(await db.schema.hasTable('migrations'))) {
        await db.schema.createTable('migrations', (table) => {
            table.increments('id');
            table.string('name').unique();
            table.integer('batch');
            table.timestamp('ran_at');
        });
    }
    const done = new Set((await db('migrations').select('name')).map((row: { name: string }) => row.name));
    const directory = fileURLToPath(new URL('./migrations/', import.meta.url));
    const batch = Number((await db('migrations').max({ batch: 'batch' }).first())?.batch ?? 0) + 1;
    const ran: string[] = [];
    for (const file of readdirSync(directory).filter((name) => /\.(m?ts|m?js)$/.test(name)).sort()) {
        const name = file.replace(/\.(m?ts|m?js)$/, '');
        if (done.has(name)) continue;
        const migration = await import(pathToFileURL(directory + file).href);
        await db.transaction(async (trx) => {
            await migration.up(trx);
            await trx('migrations').insert({ name, batch, ran_at: new Date() });
        });
        ran.push(name);
    }
    return ran;
}

/** Tables of personal data: every row belongs to one user (`user_id`). */
export const OWNED_TABLES = ['exercises', 'routines', 'routine_exercises', 'workouts', 'workout_sets', 'body_metrics', 'coach_messages', 'coach_actions', 'coach_profile', 'weekly_reviews', 'user_settings', 'protein_entries', 'food_entries', 'my_foods', 'recipes', 'recipe_items'] as const;
type OwnedTable = (typeof OWNED_TABLES)[number];

/** A query on the current user's rows only; its inserts are stamped with the current user (`user_id`). */
export function mine(table: OwnedTable, connection: Knex = db) {
    const userId = uid();
    const query = connection(table).where(`${table}.user_id`, userId);
    const insert = query.insert.bind(query) as (...args: any[]) => any;
    const stamp = (row: Record<string, unknown>) => ({ ...row, user_id: userId });
    (query as any).insert = (rows: any, ...rest: any[]) => insert(Array.isArray(rows) ? rows.map(stamp) : stamp(rows), ...rest);
    return query;
}

/** A row to insert, stamped with the current user. */
export function own<T extends Record<string, unknown>>(row: T): T & { user_id: number } {
    return { ...row, user_id: uid() };
}
