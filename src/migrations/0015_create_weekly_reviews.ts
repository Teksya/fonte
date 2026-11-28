import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Weekly review written by the coach every Sunday evening (one per week, keyed by its Monday).
    await db.schema.createTable('weekly_reviews', (table) => {
        table.increments('id');
        table.date('week_start').notNullable().unique();
        table.text('content').notNullable();
        table.dateTime('created_at').notNullable();
    });
}
