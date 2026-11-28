import type { Knex } from '@navette-js/database';

// Database notifications (the bell).
export async function up(db: Knex): Promise<void> {
    await db.schema.createTable('notifications', (table) => {
        table.string('id', 36).primary();
        table.string('type');
        table.string('notifiable_type');
        table.integer('notifiable_id');
        table.text('data');
        table.timestamp('read_at').nullable();
        table.timestamps();
        table.index(['notifiable_type', 'notifiable_id']);
    });
}
