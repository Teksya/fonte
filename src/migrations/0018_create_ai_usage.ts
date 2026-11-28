import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // One row per call to the Claude API: what it was for and the tokens it used (for the quotas).
    await db.schema.createTable('ai_usage', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.string('kind').notNullable(); // chat | review | weekly
        table.integer('input_tokens').defaultTo(0);
        table.integer('output_tokens').defaultTo(0);
        table.dateTime('created_at').notNullable();
        table.index(['user_id', 'created_at']);
        table.index(['created_at']);
    });
}
