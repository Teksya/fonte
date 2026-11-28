import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    await db.schema.alterTable('coach_messages', (table) => {
        // JSON list of what the coach did while answering ("Séance type créée : Push"…).
        table.text('events').nullable();
    });
}
