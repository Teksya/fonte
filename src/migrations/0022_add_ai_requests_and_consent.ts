import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    await db.schema.alterTable('users', (table) => {
        // When an account without the AI asked for it (null: no pending request).
        table.timestamp('ai_requested_at').nullable();
        // When the user agreed, at registration, to the processing of their health data (weight, measurements, photos).
        table.timestamp('consented_at').nullable();
    });
}

export async function down(db: Knex): Promise<void> {
    await db.schema.alterTable('users', (table) => {
        table.dropColumn('ai_requested_at');
        table.dropColumn('consented_at');
    });
}
