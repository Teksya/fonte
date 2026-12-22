import type { Knex } from '@navette-js/database';

// An administrator can suspend an account: it keeps its data but cannot sign in anymore (src/users.ts).
export async function up(db: Knex): Promise<void> {
    await db.schema.alterTable('users', (table) => { table.timestamp('suspended_at').nullable(); });
    // SKIP_EMAIL_VERIFICATION is gone: an administrator who signed up under it must not be locked out by the
    // verification page, being the one who confirms the addresses of the others.
    await db('users').where('role', 'admin').whereNull('email_verified_at').update({ email_verified_at: new Date().toISOString().slice(0, 19).replace('T', ' ') });
}

export async function down(db: Knex): Promise<void> {
    await db.schema.alterTable('users', (table) => { table.dropColumn('suspended_at'); });
}
