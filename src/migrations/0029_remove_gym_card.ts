import type { Knex } from '@navette-js/database';

// The « Ma salle » page (a gym's entry QR code) is gone: the identifiers, password and tokens it kept are erased.
export async function up(db: Knex): Promise<void> {
    await db('user_settings').whereIn('key', ['fp_email', 'fp_password', 'fp_tokens', 'fp_number', 'fp_external_id']).delete();
}

export async function down(): Promise<void> { /* erased for good */ }
