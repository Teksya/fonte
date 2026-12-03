// Meal plans: one meal to a week, targets per meal (today: what is left), figures from the food table, shopping list,
// adding a planned meal to the log, preparation in the background, and the page.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings, setSchedule } from '../src/settings.ts';
import { addFood, dayTotals, setNutritionPrefs } from '../src/nutrition.ts';
import { today } from '../src/protein.ts';
import { buildPlan, lastMealPlan, logPlannedMeal, mealTargets, normalizeOptions, planJob, savePlan, shoppingList, startMealPlan, type MealPlan } from '../src/mealPlan.ts';

let user: number;
const as = <T>(fn: () => Promise<T>): Promise<T> => withUser(user, fn);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const tomorrow = () => addDays(today(), 1);
const item = (food: string, ref: string | null, grams: number, kcal100: number | null = null) => ({ food, ref, grams, kcal_100g: kcal100, protein_100g: ref ? null : 5, carbs_100g: ref ? null : 10, fat_100g: ref ? null : 5 });

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Olivier', email: 'olivier@plan.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(user);
    await loadSettings(user);
    setCurrentPanel(panel);
    actingAs({ id: user, name: 'Olivier', email: 'olivier@plan.test' });
    await as(() => setNutritionPrefs({ kcal_custom: 2400, meals_per_day: 4 }));
});
after(() => db.destroy());

test('options: from today, one to seven days, known meals only', () => {
    const options = normalizeOptions({ start: '2020-01-01', days: 12, meals: ['diner', 'brunch'] });
    assert.equal(options.start, today(), 'never in the past');
    assert.equal(options.days, 7);
    assert.deepEqual(options.meals, ['diner']);
    assert.deepEqual(normalizeOptions({ meals: [] }).meals, ['petit_dejeuner', 'dejeuner', 'collation', 'diner'], 'nothing ticked: every meal');
    assert.equal(normalizeOptions({ days: 0 }).days, 1);
});

test('each meal gets a share of the day; today, a share of what is left after the food log', async () => {
    await as(async () => {
        await setSchedule({ days: [['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'][new Date(`${tomorrow()}T12:00:00Z`).getUTCDay()]] });
        const [day1, day2] = await mealTargets(normalizeOptions({ start: tomorrow(), days: 2, meals: ['petit_dejeuner', 'dejeuner', 'collation', 'diner'] }));
        assert.deepEqual(day1.meals.map((m) => m.target.kcal), [600, 840, 240, 720], '25 / 35 / 10 / 30 %');
        assert.equal(day1.training, true, 'a training day from the schedule');
        assert.equal(day2.training, false);

        await addFood({ label: 'Repas du midi', meal: 'dejeuner', kcal: 1000, protein: 40 });
        const [beforeBreakfast] = await mealTargets(normalizeOptions({ start: today(), days: 1, meals: ['diner'], eaten: true }));
        assert.equal(beforeBreakfast.meals[0].target.kcal, Math.round(2400 * 0.65 - 1000), 'breakfast and snack not logged yet: their share is kept');
        await addFood({ label: 'Tartines', meal: 'petit_dejeuner', kcal: 400 });
        await addFood({ label: 'Pomme', meal: 'collation', kcal: 80 });
        const [onlyDinner] = await mealTargets(normalizeOptions({ start: today(), days: 1, meals: ['diner'], eaten: true }));
        assert.equal(onlyDinner.meals[0].target.kcal, 2400 - (await dayTotals()).kcal, 'only dinner left: all that is left');
        const [ignoring] = await mealTargets(normalizeOptions({ start: today(), days: 1, meals: ['diner'], eaten: false }));
        assert.equal(ignoring.meals[0].target.kcal, 720);
    });
});

test('the plan keeps only what was asked, computes the figures from the table, and adds up the shopping list', async () => {
    await as(async () => {
        const options = normalizeOptions({ start: tomorrow(), days: 2, meals: ['dejeuner', 'diner'], batch: true });
        const slots = await mealTargets(options);
        const answer = {
            summary: 'Simple', tips: ['Cuis le riz pour deux jours'],
            days: [
                { date: slots[0].date, meals: [
                    { meal: 'dejeuner', title: '<b>Riz poulet</b>', minutes: 20, steps: ['Cuire'], leftover: false, items: [item('Riz', 'ciqual:9100', 200), item('Sauce maison', null, 50, 200)] },
                    { meal: 'diner', title: 'Omelette', minutes: 10, steps: [], leftover: false, items: [item('Oeuf', 'ciqual:22000', 100)] },
                    { meal: 'collation', title: 'Pas demandé', minutes: 0, steps: [], leftover: false, items: [item('Oeuf', 'ciqual:22000', 50)] },
                ] },
                { date: slots[1].date, meals: [{ meal: 'dejeuner', title: 'Riz poulet', minutes: 0, steps: [], leftover: true, items: [item('Riz', 'ciqual:9100', 200)] }] },
                { date: '2099-01-01', meals: [] },
            ],
        };
        const plan = await buildPlan(options, slots, answer);
        assert.equal(plan.days.length, 2);
        assert.deepEqual(plan.days[0].meals.map((m) => m.meal), ['dejeuner', 'diner'], 'a meal not asked is dropped');
        assert.equal(plan.days[1].meals.length, 1, 'a meal the AI forgot is simply missing');
        const egg = plan.days[0].meals[1];
        assert.equal(egg.items[0].source, 'ciqual');
        assert.equal(egg.kcal, 140, 'Oeuf cru, 100 g: from the table');
        assert.equal(plan.days[0].meals[0].items[1].source, 'estimate');
        assert.equal(plan.days[0].meals[0].items[1].kcal, 100);
        assert.ok(plan.days[1].meals[0].leftover);
        assert.equal(plan.days[0].kcal, plan.days[0].meals.reduce((sum, m) => sum + (m.kcal ?? 0), 0));
        const rice = plan.shopping.find((s) => s.grams === 400);
        assert.ok(rice, 'the rice of both days is added up');
        assert.deepEqual(shoppingList(plan.days).map((s) => s.grams), plan.shopping.map((s) => s.grams));
        await savePlan(plan);
    });
});

test('a planned meal goes into the log on its day, once', async () => {
    await as(async () => {
        const plan = (await lastMealPlan())!;
        const meal = await logPlannedMeal(0, 1);
        assert.equal(meal.title, 'Omelette');
        const rows = await db('food_entries').where({ user_id: user, date: plan.days[0].date });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].meal, 'diner');
        assert.equal(rows[0].food_ref, 'ciqual:22000');
        assert.equal((await lastMealPlan())!.days[0].meals[1].logged, true);
        await assert.rejects(logPlannedMeal(0, 1), /déjà/);
        await assert.rejects(logPlannedMeal(5, 0), /plus dans ton plan/);
    });
});

test('the preparation runs in the background: one at a time, then the bell; a failure is shown', async () => {
    await as(async () => {
        const plan = (await lastMealPlan())!;
        let finish!: () => void;
        const done = new Promise<void>((resolve) => { finish = resolve; });
        assert.equal(await startMealPlan({ days: 1 }, async () => { await done; return plan; }), true);
        assert.equal((await planJob())?.status, 'running');
        assert.equal(await startMealPlan({ days: 1 }, async () => plan), false, 'one at a time');
        finish();
        for (let i = 0; i < 50 && (await planJob()); i++) await new Promise((r) => setTimeout(r, 10));
        assert.equal(await planJob(), null);
        const bell = await db('notifications').where('notifiable_id', user).orderBy('created_at', 'desc').first('data');
        assert.match(String(bell.data), /Tes repas sont prêts/);

        assert.equal(await startMealPlan({ days: 1 }, async () => { throw new Error('API'); }), true);
        for (let i = 0; i < 50 && (await planJob())?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
        assert.equal((await planJob())?.status, 'error');
    });
});

test('the page shows the plan by day, its buttons, the shopping list and the failure', async () => {
    const { Nutrition } = await import('../src/app/pages/Nutrition.ts');
    await as(async () => {
        await livewire(Nutrition).assertOk()
            .assertSee('Tes repas des 2 prochains jours').assertSee('<b>Riz poulet</b>').assertSee('reste de la veille')
            .assertSee('dans ton journal').assertSee('Ajouter au journal').assertSee('Liste de courses').assertSee('Repas non préparés');
    });
});
