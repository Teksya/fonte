import type { Knex } from '@navette-js/database';

export async function up(db: Knex): Promise<void> {
    // Food log: what was eaten each day, with its energy and macronutrients (any of them may be unknown).
    await db.schema.createTable('food_entries', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.date('date').notNullable();
        table.string('meal').nullable();
        table.string('label').notNullable();
        table.integer('kcal').nullable();
        table.float('protein').nullable();
        table.float('carbs').nullable();
        table.float('fat').nullable();
        // Estimated by the AI from a description (shown as such), or typed by the user.
        table.boolean('estimated').notNullable().defaultTo(false);
        table.dateTime('created_at').notNullable();
        table.index(['user_id', 'date']);
    });
    // The protein tracker becomes part of the food log: its entries move over, protein only.
    const rows = await db('protein_entries').select();
    for (const row of rows) {
        await db('food_entries').insert({ user_id: row.user_id, date: row.date, meal: null, label: row.label || 'Protéines', protein: row.grams, created_at: row.created_at });
    }
    await db('protein_entries').delete();
}

export async function down(db: Knex): Promise<void> {
    await db.schema.dropTable('food_entries');
}
