import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    await db.schema.createTable('users', (table) => {
        table.increments('id');
        table.string('name');
        table.string('email').unique();
        table.string('password');
        // `admin` users can sign in to the admin panel.
        table.string('role').defaultTo('user');
        table.timestamp('email_verified_at').nullable();
        table.timestamps();
    });
}
