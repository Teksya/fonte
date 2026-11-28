import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // The AI runs on the owner's API key: a new account has no AI until an administrator allows it.
    await db.schema.alterTable('users', (table) => { table.boolean('ai_allowed').notNullable().defaultTo(false); });
    // Accounts created before this change keep the AI they had.
    await db('users').update({ ai_allowed: true });
    // Email verification starts now: the accounts that already exist are not asked to verify their address.
    await db('users').whereNull('email_verified_at').update({ email_verified_at: new Date().toISOString().slice(0, 19).replace('T', ' ') });
}

export async function down(db: Knex): Promise<void> {
    await db.schema.alterTable('users', (table) => { table.dropColumn('ai_allowed'); });
}
