import type { Knex } from '@navette-js/database';

// The iPhone app: API tokens, and what the delta sync needs (see src/sync.ts and docs/api-ios.md).
//
// Every synced row gets a `uuid` (unique per account, shared with the phone), an `updated_at` (the newest modification
// wins) and a `sync_rev`: a value of the global counter `sync_clock`, bumped at each change. The phone asks for the rows
// whose `sync_rev` is above the cursor it got last time. Deleted rows are noted in `sync_deletions`.
//
// SQLite triggers keep all this up to date, whatever code path writes (pages, coach, imports, backups), so nothing else
// has to think about the sync. A change of a routine's exercise or of a workout's set counts as a change of the routine
// or of the workout. Careful: when Knex rebuilds a table (some `alterTable()` changes on SQLite), its triggers are
// dropped; a later migration doing that must create them again (`syncTriggers()` below).
//
// Written to also run on a database where an earlier, lost version of the sync added some of these columns or tables:
// existing columns are kept (and their uuids made valid), unknown triggers of the synced tables are replaced.

/** Synced tables: [kind sent to the phone, table, columns whose change counts as a modification]. */
export const SYNCED: [string, string, string[]][] = [
    ['exercise', 'exercises', ['name', 'muscle', 'equipment', 'kind', 'level', 'rest_seconds', 'rep_min', 'rep_max', 'increment_kg', 'notes', 'howto', 'image_key', 'is_archived']],
    ['routine', 'routines', ['name', 'notes', 'sort', 'archived_at']],
    ['workout', 'workouts', ['routine_id', 'name', 'started_at', 'ended_at', 'notes', 'plan', 'archived_at']],
    ['body_metric', 'body_metrics', ['date', 'weight_kg', 'waist_cm', 'body_fat', 'notes']],
    ['food_entry', 'food_entries', ['date', 'meal', 'label', 'kcal', 'protein', 'carbs', 'fat', 'created_at']],
    ['my_food', 'my_foods', ['name', 'kcal', 'protein', 'carbs', 'fat']],
];

/** Child tables: [table, parent table, key to the parent, columns whose change counts]. */
const CHILDREN: [string, string, string, string[]][] = [
    ['routine_exercises', 'routines', 'routine_id', ['routine_id', 'exercise_id', 'sort', 'sets', 'rep_min', 'rep_max', 'rest_seconds', 'superset']],
    ['workout_sets', 'workouts', 'workout_id', ['workout_id', 'exercise_id', 'exercise_order', 'set_number', 'weight', 'reps', 'rpe', 'heart_rate', 'is_warmup', 'set_type', 'done_at']],
];

const NOW = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
/** A random version 4 UUID, in lower case. */
export const UUID_SQL = "lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))";
const REV = '(SELECT rev FROM sync_clock WHERE id = 1)';
const BUMP = 'UPDATE sync_clock SET rev = rev + 1 WHERE id = 1;';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function columns(db: Knex, table: string): Promise<string[]> {
    return ((await db.raw(`PRAGMA table_info(${table})`)) as { name: string }[]).map((column) => column.name);
}

/** Moves aside a table left by an earlier version when it lacks a column this version needs. */
async function setAside(db: Knex, table: string, needed: string[]): Promise<void> {
    if (!(await db.schema.hasTable(table))) return;
    const have = await columns(db, table);
    if (needed.every((name) => have.includes(name))) return;
    let name = `${table}_legacy`;
    for (let i = 2; await db.schema.hasTable(name); i++) name = `${table}_legacy${i}`;
    await db.raw(`ALTER TABLE ${table} RENAME TO ${name}`);
}

/** (Re)creates the triggers of the sync. */
export async function syncTriggers(db: Knex): Promise<void> {
    const tables = [...SYNCED.map(([, table]) => table), ...CHILDREN.map(([table]) => table)];
    // Triggers of these tables left by an earlier version (the app itself has no other trigger).
    const old: { name: string }[] = await db('sqlite_master').where('type', 'trigger').whereIn('tbl_name', tables).select('name');
    for (const { name } of old) await db.raw(`DROP TRIGGER IF EXISTS "${name.replace(/"/g, '""')}"`);

    for (const [kind, table, synced] of SYNCED) {
        const changed = synced.map((column) => `NEW.${column} IS NOT OLD.${column}`).join(' OR ');
        // A new row: its uuid, its modification date (unless given) and its revision. A deletion noted for the same uuid
        // (a backup restored, a row deleted then sent again) is forgotten.
        await db.raw(`CREATE TRIGGER sync_${table}_insert AFTER INSERT ON ${table} WHEN NEW.user_id IS NOT NULL BEGIN
            ${BUMP}
            UPDATE ${table} SET uuid = COALESCE(NEW.uuid, ${UUID_SQL}), updated_at = COALESCE(NEW.updated_at, ${NOW}), sync_rev = ${REV} WHERE id = NEW.id;
            DELETE FROM sync_deletions WHERE user_id = NEW.user_id AND kind = '${kind}' AND uuid = (SELECT uuid FROM ${table} WHERE id = NEW.id);
        END`);
        // A change of a synced column: a new revision, and the modification date when the code did not set it. A new uuid
        // or modification date alone (the sync) is a new revision, without changing the date.
        await db.raw(`CREATE TRIGGER sync_${table}_update AFTER UPDATE ON ${table}
            WHEN NEW.user_id IS NOT NULL AND NEW.sync_rev IS OLD.sync_rev AND (${changed} OR NEW.uuid IS NOT OLD.uuid OR NEW.updated_at IS NOT OLD.updated_at) BEGIN
            ${BUMP}
            UPDATE ${table} SET sync_rev = ${REV}, uuid = COALESCE(NEW.uuid, ${UUID_SQL}),
                updated_at = CASE WHEN NEW.updated_at IS OLD.updated_at AND (${changed}) THEN ${NOW} ELSE NEW.updated_at END WHERE id = NEW.id;
        END`);
        await db.raw(`CREATE TRIGGER sync_${table}_delete AFTER DELETE ON ${table} WHEN OLD.user_id IS NOT NULL AND OLD.uuid IS NOT NULL BEGIN
            ${BUMP}
            INSERT INTO sync_deletions (user_id, kind, uuid, deleted_at, rev) VALUES (OLD.user_id, '${kind}', OLD.uuid, ${NOW}, ${REV});
        END`);
    }

    for (const [table, parent, key, synced] of CHILDREN) {
        const touch = (row: string) => `${BUMP}
            UPDATE ${parent} SET updated_at = ${NOW}, sync_rev = ${REV} WHERE id = ${row}.${key};`;
        const insertUuid = table === 'workout_sets' ? `UPDATE ${table} SET uuid = ${UUID_SQL} WHERE id = NEW.id AND NEW.uuid IS NULL;` : '';
        await db.raw(`CREATE TRIGGER sync_${table}_insert AFTER INSERT ON ${table} BEGIN ${insertUuid} ${touch('NEW')} END`);
        const changed = synced.map((column) => `NEW.${column} IS NOT OLD.${column}`).join(' OR ');
        await db.raw(`CREATE TRIGGER sync_${table}_update AFTER UPDATE ON ${table} WHEN ${changed} BEGIN ${touch('NEW')}
            UPDATE ${parent} SET updated_at = ${NOW}, sync_rev = ${REV} WHERE id = OLD.${key} AND OLD.${key} IS NOT NEW.${key}; END`);
        await db.raw(`CREATE TRIGGER sync_${table}_delete AFTER DELETE ON ${table} BEGIN ${touch('OLD')} END`);
    }
}

export async function up(db: Knex): Promise<void> {
    // Tokens of the iPhone app (and of any other client): only their SHA-256 is kept.
    await setAside(db, 'api_tokens', ['user_id', 'token_hash']);
    if (!(await db.schema.hasTable('api_tokens'))) {
        await db.schema.createTable('api_tokens', (table) => {
            table.increments('id');
            table.integer('user_id').notNullable().index();
            table.string('token_hash', 64).notNullable().unique();
            table.string('name').notNullable();
            table.dateTime('created_at').notNullable();
            table.dateTime('last_used_at').nullable();
        });
    }

    await setAside(db, 'sync_clock', ['id', 'rev']);
    if (!(await db.schema.hasTable('sync_clock'))) {
        await db.schema.createTable('sync_clock', (table) => {
            table.integer('id').primary();
            table.integer('rev').notNullable();
        });
    }
    if (!(await db('sync_clock').where('id', 1).first())) await db('sync_clock').insert({ id: 1, rev: 0 });

    await setAside(db, 'sync_deletions', ['user_id', 'kind', 'uuid', 'deleted_at', 'rev']);
    if (!(await db.schema.hasTable('sync_deletions'))) {
        await db.schema.createTable('sync_deletions', (table) => {
            table.increments('id');
            table.integer('user_id').notNullable();
            table.string('kind').notNullable();
            table.string('uuid').notNullable();
            table.dateTime('deleted_at').notNullable();
            table.integer('rev').notNullable();
            table.index(['user_id', 'rev']);
        });
    }

    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
    for (const table of [...SYNCED.map(([, table]) => table), 'workout_sets']) {
        const have = await columns(db, table);
        const hadUuid = have.includes('uuid');
        // Plain columns (no constraint): adding them does not rebuild the table.
        if (!hadUuid) await db.raw(`ALTER TABLE ${table} ADD COLUMN uuid varchar(36)`);
        if (!have.includes('updated_at')) await db.raw(`ALTER TABLE ${table} ADD COLUMN updated_at datetime`);
        if (table !== 'workout_sets' && !have.includes('sync_rev')) await db.raw(`ALTER TABLE ${table} ADD COLUMN sync_rev integer`);
        if (table === 'workout_sets' && !have.includes('set_type')) await db.raw('ALTER TABLE workout_sets ADD COLUMN set_type varchar(16)');

        // The exercise catalog (no owner) is copied to each new account: the copies get their own uuid.
        if (table === 'exercises') await db('exercises').whereNull('user_id').update({ uuid: null });
        if (hadUuid) {
            // Uuids of an earlier version: lower case, valid, unique per account.
            const rows: { id: number; user_id: number; uuid: string | null }[] = await db(table).whereNotNull('user_id').whereNotNull('uuid').select('id', 'user_id', 'uuid');
            const seen = new Set<string>();
            for (const row of rows) {
                const uuid = String(row.uuid).trim().toLowerCase();
                const key = `${row.user_id}:${uuid}`;
                if (UUID_RE.test(uuid) && !seen.has(key)) {
                    seen.add(key);
                    if (uuid !== row.uuid) await db(table).where('id', row.id).update({ uuid });
                } else {
                    await db(table).where('id', row.id).update({ uuid: null });
                }
            }
        }
        await db.raw(`UPDATE ${table} SET uuid = ${UUID_SQL} WHERE uuid IS NULL AND user_id IS NOT NULL`);
        const created = (await columns(db, table)).includes('created_at') ? 'created_at, ' : '';
        await db.raw(`UPDATE ${table} SET updated_at = COALESCE(${created}?) WHERE updated_at IS NULL`, [stamp]);
        if (table !== 'workout_sets') {
            await db.raw(`UPDATE ${table} SET sync_rev = 1 WHERE sync_rev IS NULL`);
            await db.raw(`CREATE INDEX IF NOT EXISTS ${table}_user_id_sync_rev_index ON ${table} (user_id, sync_rev)`);
        }
        await db.raw(`CREATE UNIQUE INDEX IF NOT EXISTS ${table}_user_id_uuid_unique ON ${table} (user_id, uuid)`);
    }
    await db('sync_clock').where('id', 1).where('rev', '<', 1).update({ rev: 1 });
    await syncTriggers(db);
}

export async function down(db: Knex): Promise<void> {
    const old: { name: string }[] = await db('sqlite_master').where('type', 'trigger').where('name', 'like', 'sync_%').select('name');
    for (const { name } of old) await db.raw(`DROP TRIGGER IF EXISTS "${name}"`);
    await db.schema.dropTableIfExists('sync_deletions');
    await db.schema.dropTableIfExists('sync_clock');
    await db.schema.dropTableIfExists('api_tokens');
}
