// Nutrition: needs computed from the profile, the food log, the quick protein entry, and the pages.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { Color, ColorManager } from '@navette-js/support';
import { useColorManager } from '@navette-js/support/ui';
import { db, migrate, mine } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings, setSchedule } from '../src/settings.ts';
import { activityFactor, addFood, basalRate, dailyNeeds, dayTotals, deleteFood, nutritionSnapshot, setNutritionPrefs } from '../src/nutrition.ts';
import { addProtein, proteinToday, today } from '../src/protein.ts';
import { mealPlanHtml, type MealPlan } from '../src/nutritionAi.ts';
import { Nutrition } from '../src/app/pages/Nutrition.ts';
import { NutritionGuide } from '../src/app/pages/NutritionGuide.ts';

let user: number;
const as = <T>(fn: () => Promise<T>): Promise<T> => withUser(user, fn);
const profile = (data: Record<string, unknown>) => db('user_settings').insert({ user_id: user, key: 'profile', value: JSON.stringify(data) }).onConflict(['user_id', 'key']).merge();

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Nina', email: 'nina@nutrition.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(user);
    await loadSettings(user);
    setCurrentPanel(panel);
    actingAs({ id: user, name: 'Nina', email: 'nina@nutrition.test' });
});
after(() => db.destroy());

test('the basal rate follows Mifflin-St Jeor, and the activity adds the training days', () => {
    assert.equal(basalRate('homme', 80, 180, 30), 1780);
    assert.equal(basalRate('femme', 60, 165, 30), 1320);
    assert.equal(basalRate(null, 60, 165, 30), 1403, 'without a sex: between both formulas');
    assert.equal(activityFactor('assis', 0), 1.25);
    assert.equal(activityFactor('assis', 4), 1.45);
    assert.equal(activityFactor('physique', 7), 1.9);
});

test('the needs come from the profile, the last weight, the schedule and the goal, or say what is missing', async () => {
    await as(async () => {
        assert.deepEqual((await dailyNeeds()).missing, ['ton poids', 'ta taille', 'ton année de naissance']);
        assert.equal((await dailyNeeds()).kcal, null);
        await profile({ first_name: 'Nina', sex: 'femme', birth_year: new Date().getFullYear() - 30, height_cm: 165, goal: 'perte' });
        await mine('body_metrics').insert({ date: today(), weight_kg: 60, created_at: '2026-01-01 00:00:00', updated_at: '2026-01-01 00:00:00' });
        await setSchedule({ days: ['mo', 'we', 'fr'] });
        const needs = await dailyNeeds();
        assert.deepEqual(needs.missing, []);
        assert.equal(needs.bmr, 1320);
        assert.equal(needs.factor, 1.4);
        assert.equal(needs.maintenance, 1850);
        assert.equal(needs.kcal, 1480, '−20 % to lose fat');
        assert.equal(needs.fat, 41, 'a quarter of the energy');
        assert.equal(needs.carbs, Math.round((1480 - needs.protein * 4 - 41 * 9) / 4), 'the rest');
        // A small person losing fat: the goal never goes below the basal rate.
        await profile({ first_name: 'Nina', sex: 'femme', birth_year: new Date().getFullYear() - 60, height_cm: 150, goal: 'perte' });
        await mine('body_metrics').insert({ date: '2099-01-01', weight_kg: 45, created_at: '2026-01-01 00:00:00', updated_at: '2026-01-01 00:00:00' });
        await setSchedule({ days: [] });
        const small = await dailyNeeds();
        assert.equal(small.kcal, Math.round(small.bmr! / 10) * 10);
        await mine('body_metrics').where('date', '2099-01-01').delete();
        await setSchedule({ days: ['mo', 'we', 'fr'] });
        await profile({ first_name: 'Nina', sex: 'femme', birth_year: new Date().getFullYear() - 30, height_cm: 165, goal: 'perte' });
        await setNutritionPrefs({ kcal_custom: 1700 });
        assert.deepEqual([(await dailyNeeds()).kcal, (await dailyNeeds()).kcalCustom], [1700, true]);
        await setNutritionPrefs({ kcal_custom: null });
        assert.match(await nutritionSnapshot(), /Objectif : 1480 kcal/);
    });
});

test('the food log adds up the day, refuses an empty line, and the quick protein entry is part of it', async () => {
    await as(async () => {
        await addFood({ label: 'Riz poulet', meal: 'dejeuner', kcal: 650, protein: 45, carbs: 80, fat: 12 });
        const id = await addFood({ label: 'Pomme', meal: 'collation', kcal: 80, carbs: 19 });
        await addProtein(30, 'Shaker');
        await assert.rejects(addFood({ label: 'Rien' }), /au moins/);
        await assert.rejects(addFood({ label: '', kcal: 100 }), /mangé/);
        assert.deepEqual(await dayTotals(), { kcal: 730, protein: 75, carbs: 99, fat: 12, entries: 3 });
        assert.equal((await proteinToday()).total, 75);
        await deleteFood(id);
        assert.equal((await dayTotals()).kcal, 650);
    });
});

test('the nutrition page shows the day, the needs and the actions; the guide opens by level', async () => {
    await as(async () => {
        await livewire(Nutrition).assertOk().assertSee('Tes besoins').assertSee('Ajouter').assertSee('Repères moyens').assertSee(`${(1480).toLocaleString('fr-FR')} kcal`);
        await livewire(Nutrition).mountAction('manualFood').fillForm({ meal: 'diner', label: 'Omelette', kcal: 300, protein: 20 }).callMountedAction().assertHasNoFormErrors();
        assert.equal((await mine('food_entries').where('label', 'Omelette').first('kcal')).kcal, 300);
        await livewire(NutritionGuide).assertOk().assertSee('Les protéines').assertSee('Pour aller plus loin').assertSee('Pas besoin');
        await profile({ first_name: 'Nina', level: 'avance' });
        await livewire(NutritionGuide).assertOk().assertSee('Les bases, tu les connais');
    });
});

test('a meal plan is shown as cards, escaped, with its shopping list', () => {
    useColorManager(new ColorManager().register({ primary: Color.Blue }));
    const plan: MealPlan = {
        summary: 'Journée simple', day: 'entrainement', created_at: '2026-11-28 10:00:00', kcal: 2200, protein: 150, carbs: 250, fat: 70,
        meals: [{ meal: 'dejeuner', title: '<b>Bowl</b>', items: [{ food: 'Riz', quantity: '80 g cru' }], steps: ['Cuire le riz'], minutes: 20, kcal: 700, protein: 45, carbs: 90, fat: 15 }],
        shopping: [{ item: 'Riz', quantity: '500 g' }], tips: ['Prépare le riz pour deux jours'],
    };
    const html = mealPlanHtml(plan);
    for (const part of [`${(2200).toLocaleString('fr-FR')} kcal`, 'Déjeuner', '&lt;b&gt;Bowl&lt;/b&gt;', '80 g cru', 'Cuire le riz', 'Liste de courses (1)', 'Jour d\'entraînement']) assert.ok(html.includes(part), part);
});
