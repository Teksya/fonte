import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    await db.schema.createTable('tasks', (table) => {
        table.increments('id');
        table.string('title');
        table.text('notes').nullable();
        table.string('priority').defaultTo('normal');
        table.date('due_date').nullable();
        table.boolean('is_done').defaultTo(false);
        table.timestamps();
    });
}
