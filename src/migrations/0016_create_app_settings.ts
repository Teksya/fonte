import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Preferences of the app (one row per setting).
    await db.schema.createTable('app_settings', (table) => {
        table.string('key').primary();
        table.text('value').notNullable();
    });
}
