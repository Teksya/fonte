import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Conversation with the AI coach (text turns only).
    await db.schema.createTable('coach_messages', (table) => {
        table.increments('id');
        table.string('role').notNullable(); // user | assistant
        table.text('content').notNullable();
        table.dateTime('created_at').notNullable();
    });

    // What the coach knows about the athlete: goal, level, injuries, schedule… (one row per field).
    await db.schema.createTable('coach_profile', (table) => {
        table.string('key').primary();
        table.text('value').notNullable();
        table.dateTime('updated_at').notNullable();
    });

    await db.schema.alterTable('workouts', (table) => {
        table.text('ai_summary').nullable();
    });
}
