// Food database: the Ciqual table, usual portions, own foods, recipes, recent foods, copying a day, backup and erasure.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings } from '../src/settings.ts';
import { addAgain, addChoice, amountOf, choiceLabel, copyDay, foodChoice, portionsFor, recentFoods, recipeTotals, searchFoods } from '../src/foods.ts';
import { MyFood, Recipe, RecipeItem } from '../src/models/gym.ts';
import { dayTotals } from '../src/nutrition.ts';
import { exportBackup, parseBackup, restoreBackup } from '../src/backup.ts';
import { deleteAccount } from '../src/erase.ts';
import { legalPage } from '../src/legal.ts';

let ana: number;
let ben: number;
const as = <T>(user: number, fn: () => Promise<T>): Promise<T> => withUser(user, fn);
async function account(name: string, email: string): Promise<number> {
    const [id] = await db('users').insert({ name, email, password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(id);
    await loadSettings(id, true);
    return id;
}
const ciqual = async (term: string) => (await searchFoods(term)).find(([ref]) => ref.startsWith('ciqual:'))!;

before(async () => {
    await migrate();
    setCurrentPanel(panel);
    ana = await account('Ana', 'ana@foods.test');
    ben = await account('Ben', 'ben@foods.test');
});
after(() => db.destroy());

test('the Ciqual table is loaded and searched without accents, best matches first', async () => {
    assert.ok(Number((await db('foods').count({ n: '*' }).first())?.n) > 3000);
    await as(ana, async () => {
        const [ref, label] = await ciqual('omelette');
        assert.match(label, /^Omelette/);
        assert.match(label, /kcal \/ 100 g/);
        assert.ok(ref.startsWith('ciqual:'));
        const egg = await searchFoods('OEUF dur');
        assert.ok(egg.some(([, text]) => /^Oeuf dur/.test(text)), 'several words, any case');
        assert.deepEqual(await searchFoods('   '), []);
    });
});

test('usual portions: an egg weighs 50 g, so 2 eggs bring what 100 g bring', async () => {
    assert.deepEqual(portionsFor('Oeuf dur').map((p) => [p.label, p.grams]), [['1 œuf', 50]]);
    assert.deepEqual(portionsFor('Oeuf, blanc (blanc d\'oeuf), cuit').map((p) => p.label), ['1 blanc d\'œuf']);
    await as(ana, async () => {
        const [ref] = (await searchFoods('oeuf dur')).find(([, text]) => /^Oeuf dur/.test(text))!;
        const egg = (await foodChoice(ref))!;
        const two = amountOf(egg, 2, egg.portions[0].key);
        const hundred = amountOf(egg, 100, 'g');
        assert.equal(two.grams, 100);
        assert.deepEqual(two.values, hundred.values);
        assert.equal(two.label, 'Oeuf dur, 2 × 1 œuf');
        assert.ok((two.values.kcal ?? 0) > 100 && (two.values.kcal ?? 0) < 180);
    });
});

test('adding a food computes its values; recent foods and copying a day add them again', async () => {
    await as(ana, async () => {
        const [rice] = await ciqual('riz blanc cuit');
        const added = await addChoice({ ref: rice, quantity: 150, unit: 'g', meal: 'dejeuner', date: '2026-11-30' });
        assert.match(added.label, /150 g$/);
        const row = await db('food_entries').where('id', added.id).first();
        assert.equal(row.food_ref, rice);
        assert.equal(row.kcal, added.values.kcal);
        await assert.rejects(addChoice({ ref: rice, quantity: 0, unit: 'g' }), /quantité/);

        const recents = await recentFoods();
        assert.equal(recents[0].label, added.label);
        assert.equal(await addAgain([recents[0].id], 'diner', '2026-12-01'), 1);
        assert.equal((await dayTotals('2026-12-01')).kcal, added.values.kcal);
        assert.equal(await copyDay('2026-11-30', [], '2026-12-02'), 1);
        assert.equal(await copyDay('2026-11-30', ['petit_dejeuner'], '2026-12-02'), 0, 'only the meals asked');
    });
});

test('own foods and recipes belong to their account; a recipe adds up its ingredients', async () => {
    const { whey, recipe } = await as(ana, async () => {
        const whey = await MyFood.query().insert({ name: 'Whey vanille', kcal: 380, protein: 78, carbs: 6, fat: 5, portion_label: '1 dose', portion_grams: 30 } as any);
        const [egg] = await ciqual('oeuf cru');
        const [butter] = await ciqual('beurre doux');
        const recipe = await Recipe.query().insert({ name: 'Omelette 2 œufs', servings: 1 } as any);
        await RecipeItem.query().insert({ recipe_id: recipe.id, food_ref: egg, grams: 100, sort: 1 } as any);
        await RecipeItem.query().insert({ recipe_id: recipe.id, food_ref: butter, grams: 5, sort: 2 } as any);
        return { whey, recipe };
    });
    await as(ana, async () => {
        const dose = (await foodChoice(`mine:${whey.id}`))!;
        assert.deepEqual(amountOf(dose, 1, 'p0').values, { kcal: 114, protein: 23.4, carbs: 1.8, fat: 1.5 });
        assert.ok((await searchFoods('whey'))[0][1].startsWith('Mes aliments · Whey vanille'));
        const totals = (await recipeTotals(recipe.id))!;
        assert.equal(totals.grams, 105);
        assert.ok((totals.perServing.kcal ?? 0) > 150 && (totals.perServing.kcal ?? 0) < 220, `omelette ${totals.perServing.kcal} kcal`);
        assert.ok((await searchFoods('omelette'))[0][0] === `recipe:${recipe.id}`, 'own recipes come first');
        const added = await addChoice({ ref: `recipe:${recipe.id}`, quantity: 2, unit: 'serving', date: '2026-12-03' });
        assert.equal(added.label, 'Omelette 2 œufs, 2 portions');
        assert.equal(added.values.kcal, Math.round(totals.perServing.kcal! * 2));
    });
    await as(ben, async () => {
        assert.equal(await foodChoice(`mine:${whey.id}`), null, 'not visible to another account');
        assert.equal(await foodChoice(`recipe:${recipe.id}`), null);
        assert.equal(await choiceLabel(`mine:${whey.id}`), null, 'nor selectable');
        assert.ok(!(await searchFoods('whey')).some(([ref]) => ref.startsWith('mine:')));
    });
});

test('the AI only picks foods and weights: the figures come from the table, its own guess only when nothing matches', async () => {
    const { estimateHtml, figuresOf, logEstimate } = await import('../src/nutritionAi.ts');
    const { searchForAi } = await import('../src/foods.ts');
    await as(ana, async () => {
        const lines = await searchForAi('oeuf dur');
        assert.match(lines, /^ciqual:22010 \| Oeuf dur \| 134 kcal, P 13\.5 g, G 0\.52 g, L 8\.62 g \/ 100 g \| portions : 1 œuf = 50 g/m);
        assert.match(await searchForAi('zzzz'), /Rien trouvé/);
        const recipe = await db('recipes').where('user_id', ana).first('id');
        const whey = await db('my_foods').where('user_id', ana).first('id');
        const estimate = await figuresOf({
            label: 'Petit-déj', note: null,
            items: [
                // The model's own numbers are ignored when the food is in the table.
                { food: '2 œufs durs', ref: 'ciqual:22010', grams: 100, kcal_100g: 999, protein_100g: 99, carbs_100g: 99, fat_100g: 99 },
                { food: 'mon omelette', ref: `recipe:${recipe.id}`, grams: 105, kcal_100g: null, protein_100g: null, carbs_100g: null, fat_100g: null },
                { food: 'shaker', ref: `mine:${whey.id}`, grams: 30, kcal_100g: null, protein_100g: null, carbs_100g: null, fat_100g: null },
                { food: 'Gâteau de mamie', ref: null, grams: 80, kcal_100g: 400, protein_100g: 5, carbs_100g: 50, fat_100g: 20 },
                { food: 'Rien', ref: 'ciqual:22010', grams: 0, kcal_100g: null, protein_100g: null, carbs_100g: null, fat_100g: null },
            ],
        }, 'repas');
        assert.deepEqual(estimate.items.map((item) => item.source), ['ciqual', 'recipe', 'mine', 'estimate']);
        assert.deepEqual([estimate.items[0].kcal, estimate.items[2].kcal, estimate.items[3].kcal], [134, 114, 320]);
        assert.ok(Math.abs(estimate.items[1].kcal - (await recipeTotals(recipe.id))!.total.kcal!) <= 1, 'the whole recipe');
        assert.equal(estimate.kcal, estimate.items.reduce((sum, item) => sum + item.kcal, 0), 'totals are the sum, computed here');
        assert.match(estimateHtml(estimate), /Ciqual.*ta recette.*ton aliment.*estimé/s);
        assert.equal(await logEstimate(estimate, 'petit_dejeuner', '2026-12-04'), 4);
        const rows = await db('food_entries').where({ user_id: ana, date: '2026-12-04' }).orderBy('id');
        assert.deepEqual(rows.map((row: any) => [row.label, Boolean(row.estimated), row.food_ref]), [
            ['Oeuf dur, 100 g', false, 'ciqual:22010'], ['Omelette 2 œufs, 105 g', false, `recipe:${recipe.id}`], ['Whey vanille, 30 g', false, `mine:${whey.id}`], ['Gâteau de mamie, 80 g', true, null],
        ]);
    });
    await as(ben, async () => {
        const whey = await db('my_foods').where('user_id', ana).first('id');
        const estimate = await figuresOf({ items: [{ food: 'whey', ref: `mine:${whey.id}`, grams: 30, kcal_100g: 400, protein_100g: 80, carbs_100g: 5, fat_100g: 5 }] }, 'x');
        assert.equal(estimate.items[0].source, 'estimate', 'another account\'s food is never read');
    });
});

test('a backup carries own foods and recipes to another account, with their references', async () => {
    const backup = await as(ana, async () => parseBackup(JSON.stringify(await exportBackup())));
    await as(ben, () => restoreBackup(backup));
    await as(ben, async () => {
        const recipe = await db('recipes').where('user_id', ben).first();
        assert.equal(recipe.name, 'Omelette 2 œufs');
        assert.equal((await recipeTotals(recipe.id))!.grams, 105);
        const entry = await db('food_entries').where({ user_id: ben, date: '2026-12-03' }).first();
        assert.equal(entry.food_ref, `recipe:${recipe.id}`, 'references point to the new recipe');
        assert.ok(await foodChoice(entry.food_ref));
    });
});

test('the pages open, the Ciqual table is credited, and deleting the account removes its foods', async () => {
    const { Nutrition } = await import('../src/app/pages/Nutrition.ts');
    const { RecipeResource } = await import('../src/app/resources/RecipeResource.ts');
    const { MyFoodResource } = await import('../src/app/resources/MyFoodResource.ts');
    actingAs({ id: ana, name: 'Ana', email: 'ana@foods.test' });
    await as(ana, async () => {
        await livewire(Nutrition).assertOk().assertSee('Ajouter un aliment').assertSee('Saisie libre');
        await livewire((RecipeResource as any).getPages().index).assertOk().assertSee('Omelette 2 œufs');
        await livewire((MyFoodResource as any).getPages().index).assertOk().assertSee('Whey vanille');
    });
    assert.match(legalPage(), /Ciqual/);
    await deleteAccount(ana);
    for (const table of ['my_foods', 'recipes', 'recipe_items']) assert.equal((await db(table).where('user_id', ana)).length, 0, table);
    assert.ok(Number((await db('foods').count({ n: '*' }).first())?.n) > 3000, 'the shared table stays');
});
