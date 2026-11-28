import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Archived routines leave the rotation; archived workouts leave the stats. Both can be restored.
    await db.schema.alterTable('routines', (table) => {
        table.dateTime('archived_at').nullable();
    });
    await db.schema.alterTable('workouts', (table) => {
        table.dateTime('archived_at').nullable();
    });
    // Mirror of the workout's archive, so that the many queries on sets filter without a join.
    await db.schema.alterTable('workout_sets', (table) => {
        table.boolean('is_archived').defaultTo(false);
    });

    // Destructive changes asked by the AI coach: they wait for the user's click in the chat.
    await db.schema.createTable('coach_actions', (table) => {
        table.increments('id');
        table.integer('message_id').nullable();
        table.string('kind').notNullable();
        table.text('payload').notNullable();
        table.text('summary').notNullable();
        table.string('status').defaultTo('pending'); // pending | done | cancelled
        table.text('result').nullable();
        table.dateTime('created_at').notNullable();
    });
}
