import { readFileSync } from 'node:fs';
import type { Knex } from '@navette-js/database';

/** Lower case, without accents or punctuation: what the food search compares. */
const searchable = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export async function up(db: Knex): Promise<void> {
    // The Ciqual table (Anses, 2025): about 3,500 generic foods, values per 100 g. Shared by every account, read only.
    await db.schema.createTable('foods', (table) => {
        table.integer('code').primary();
        table.string('name', 300).notNullable();
        table.string('search', 300).notNullable();
        table.string('group_name').nullable();
        table.string('subgroup').nullable();
        table.float('kcal').nullable();
        table.float('protein').nullable();
        table.float('carbs').nullable();
        table.float('fat').nullable();
        table.float('fibres').nullable();
        table.float('sugars').nullable();
        table.float('salt').nullable();
    });
    // Foods an account adds (a protein powder, a product of the shop), per 100 g, with an optional usual portion.
    await db.schema.createTable('my_foods', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable().index();
        table.string('name').notNullable();
        table.string('search').notNullable();
        table.float('kcal').nullable();
        table.float('protein').nullable();
        table.float('carbs').nullable();
        table.float('fat').nullable();
        table.string('portion_label').nullable();
        table.float('portion_grams').nullable();
        table.dateTime('created_at').notNullable();
        table.dateTime('updated_at').notNullable();
    });
    // Recipes: ingredients from the foods above, with their quantity; the values per 100 g are copied so a recipe keeps
    // its figures if one of its foods is deleted or the table is updated.
    await db.schema.createTable('recipes', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable().index();
        table.string('name').notNullable();
        table.string('search').notNullable();
        table.float('servings').notNullable().defaultTo(1);
        table.text('notes').nullable();
        table.dateTime('created_at').notNullable();
        table.dateTime('updated_at').notNullable();
    });
    await db.schema.createTable('recipe_items', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable().index();
        table.integer('recipe_id').notNullable().references('recipes.id').onDelete('CASCADE');
        table.string('food_ref').notNullable();
        table.string('name').notNullable();
        table.float('grams').notNullable();
        table.float('kcal').nullable();
        table.float('protein').nullable();
        table.float('carbs').nullable();
        table.float('fat').nullable();
        table.integer('sort').defaultTo(0);
    });
    // What a line of the food log came from, to add it again in one tap (recent foods).
    await db.schema.alterTable('food_entries', (table) => {
        table.string('food_ref').nullable();
        table.float('quantity').nullable();
        table.string('unit').nullable();
    });

    const data = JSON.parse(readFileSync(new URL('../../data/ciqual-2025.json', import.meta.url), 'utf8')) as { foods: (string | number | null)[][] };
    const rows = data.foods.map(([code, name, group, subgroup, kcal, protein, carbs, fat, fibres, sugars, salt]) => ({
        code, name, search: searchable(String(name)), group_name: group, subgroup, kcal, protein, carbs, fat, fibres, sugars, salt,
    }));
    // SQLite accepts at most 999 variables per statement: 12 columns × 80 rows.
    for (let i = 0; i < rows.length; i += 80) await db('foods').insert(rows.slice(i, i + 80));
}

export async function down(db: Knex): Promise<void> {
    await db.schema.alterTable('food_entries', (table) => { table.dropColumn('food_ref'); table.dropColumn('quantity'); table.dropColumn('unit'); });
    await db.schema.dropTable('recipe_items');
    await db.schema.dropTable('recipes');
    await db.schema.dropTable('my_foods');
    await db.schema.dropTable('foods');
}
