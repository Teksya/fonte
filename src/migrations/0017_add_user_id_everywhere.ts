import type { Knex } from '@navette-js/database';

// Each account gets its own data. Existing data goes to MIGRATION_OWNER_EMAIL (or the first admin); the exercises
// present now are also kept as the catalog template (user_id null) copied to each new account.
const OWNED = ['exercises', 'routines', 'routine_exercises', 'workouts', 'workout_sets', 'body_metrics', 'coach_messages', 'coach_actions'];

export async function up(db: Knex): Promise<void> {
    const owner = (process.env.MIGRATION_OWNER_EMAIL ? await db('users').where('email', process.env.MIGRATION_OWNER_EMAIL).first('id') : null)
        ?? await db('users').where('role', 'admin').orderBy('id').first('id')
        ?? await db('users').orderBy('id').first('id');
    const ownerId: number | null = owner?.id ?? null;

    for (const table of OWNED) {
        // A plain indexed column: with SQLite, adding a foreign key rebuilds the table, and the rebuild cascades
        // deletions to the child tables (sets of the workouts, exercises of the routines).
        await db.schema.alterTable(table, (t) => {
            t.integer('user_id').nullable();
            t.index(['user_id']);
        });
        if (ownerId !== null) await db(table).update({ user_id: ownerId });
    }

    // Catalog template: a copy of the exercises, without owner (with no user yet, the exercises already are the template).
    if (ownerId !== null) {
        const exercises: any[] = await db('exercises').where('user_id', ownerId);
        for (const { id: _id, user_id: _owner, ...exercise } of exercises) await db('exercises').insert({ ...exercise, user_id: null });
    }

    // Keyed per user: profile of the coach, weekly reviews, settings.
    const profile: any[] = await db('coach_profile');
    await db.schema.dropTable('coach_profile');
    await db.schema.createTable('coach_profile', (t) => {
        t.integer('user_id').notNullable().references('users.id').onDelete('CASCADE');
        t.string('key').notNullable();
        t.text('value').notNullable();
        t.dateTime('updated_at').notNullable();
        t.primary(['user_id', 'key']);
    });
    if (ownerId !== null && profile.length) await db('coach_profile').insert(profile.map((p) => ({ ...p, user_id: ownerId })));

    const reviews: any[] = await db('weekly_reviews');
    await db.schema.dropTable('weekly_reviews');
    await db.schema.createTable('weekly_reviews', (t) => {
        t.increments('id');
        t.integer('user_id').notNullable().references('users.id').onDelete('CASCADE');
        t.date('week_start').notNullable();
        t.text('content').notNullable();
        t.dateTime('created_at').notNullable();
        t.unique(['user_id', 'week_start']);
    });
    if (ownerId !== null && reviews.length) await db('weekly_reviews').insert(reviews.map(({ id: _id, ...r }) => ({ ...r, user_id: ownerId })));

    await db.schema.createTable('user_settings', (t) => {
        t.integer('user_id').notNullable().references('users.id').onDelete('CASCADE');
        t.string('key').notNullable();
        t.text('value').notNullable();
        t.primary(['user_id', 'key']);
    });
    const settings: any[] = await db('app_settings');
    if (ownerId !== null && settings.length) await db('user_settings').insert(settings.map((s) => ({ ...s, user_id: ownerId })));
    await db.schema.dropTable('app_settings');

    // The client id of a set is unique per user, not globally.
    await db.schema.alterTable('workout_sets', (t) => {
        t.dropUnique(['client_id']);
        t.unique(['user_id', 'client_id']);
    });
}
