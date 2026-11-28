import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Devices that receive the rest notifications (Web Push), one row per browser/phone of a user.
    await db.schema.createTable('push_subscriptions', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.text('endpoint').notNullable().unique();
        table.text('keys').notNullable();
        table.dateTime('created_at').notNullable();
        table.index(['user_id']);
    });
}
