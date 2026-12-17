import type { Knex } from '@navette-js/database';

// Reports of objectionable content (src/reports.ts): a public profile, from its page, or an answer of the AI coach.
// `target` is the pseudo of the profile or the id of the coach message; `snapshot` a copy of what was reported, kept
// even if it changes or is deleted. No IP address is stored (the limit per visitor stays in memory).
export async function up(db: Knex): Promise<void> {
    await db.schema.createTable('reports', (table) => {
        table.increments('id');
        table.string('kind', 16).notNullable();
        table.integer('target_user_id').notNullable().index();
        table.string('target', 64).notNullable();
        table.string('reason', 32).notNullable();
        table.text('text').nullable();
        table.text('snapshot').nullable();
        table.integer('reporter_user_id').nullable();
        table.string('status', 8).notNullable().defaultTo('open');
        table.dateTime('created_at').notNullable();
        table.dateTime('handled_at').nullable();
        table.index(['status', 'created_at']);
    });
}

export async function down(db: Knex): Promise<void> {
    await db.schema.dropTableIfExists('reports');
}
