// The AI for nutrition: estimating a meal described in words, and preparing a day of meals that fits the needs and
// preferences. Both answer in a JSON shape (structured output), shown with Navette's components.
import { e, ui } from '@navette-js/support/ui';
import { uid } from './context.ts';
import { structuredAnswer } from './coach.ts';
import { db } from './database.ts';
import { Diet, FoodBudget, Meal } from './enums.ts';
import { now } from './gym.ts';
import { dailyNeeds, getNutritionPrefs } from './nutrition.ts';
import { getSchedule } from './settings.ts';

const MACROS = {
    kcal: { type: 'integer' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
} as const;

const ESTIMATE_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['label', 'items', 'kcal', 'protein', 'carbs', 'fat', 'note'],
    properties: {
        label: { type: 'string', description: 'Nom court du repas, 40 caractères maximum.' },
        items: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false, required: ['food', 'quantity', 'kcal', 'protein', 'carbs', 'fat'],
                properties: { food: { type: 'string' }, quantity: { type: 'string', description: 'Quantité estimée : « 150 g », « 1 bol ».' }, ...MACROS },
            },
        },
        ...MACROS,
        note: { type: ['string', 'null'], description: 'Une phrase si une quantité est très incertaine, sinon null.' },
    },
} as const;

export type MealEstimate = { label: string; items: { food: string; quantity: string; kcal: number; protein: number; carbs: number; fat: number }[]; kcal: number; protein: number; carbs: number; fat: number; note: string | null };

/** Energy and macronutrients of a meal described in words (« une assiette de pâtes bolognaise et un yaourt »). */
export async function estimateMeal(description: string): Promise<MealEstimate> {
    const text = String(description ?? '').trim().slice(0, 600);
    if (!text) throw new Error('Décris ce que tu as mangé.');
    const answer = await structuredAnswer('nutrition', `Estime les calories et les macronutriments de ce repas, aliment par aliment, avec des portions réalistes pour un adulte quand la quantité n'est pas donnée. Valeurs de la table Ciqual quand tu les connais. Repas : « ${text} »`, ESTIMATE_SCHEMA as unknown as Record<string, unknown>, 3000) as MealEstimate;
    const n = (value: unknown) => Math.max(0, Math.round(Number(value) || 0));
    return {
        label: String(answer.label ?? text).slice(0, 80),
        items: (Array.isArray(answer.items) ? answer.items : []).slice(0, 12).map((item) => ({ food: String(item.food).slice(0, 80), quantity: String(item.quantity).slice(0, 40), kcal: n(item.kcal), protein: n(item.protein), carbs: n(item.carbs), fat: n(item.fat) })),
        kcal: n(answer.kcal), protein: n(answer.protein), carbs: n(answer.carbs), fat: n(answer.fat),
        note: answer.note ? String(answer.note).slice(0, 200) : null,
    };
}

const PLAN_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['summary', 'meals', 'kcal', 'protein', 'carbs', 'fat', 'shopping', 'tips'],
    properties: {
        summary: { type: 'string', description: 'Une phrase : l\'idée de la journée.' },
        meals: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false,
                required: ['meal', 'title', 'items', 'steps', 'minutes', ...Object.keys(MACROS)],
                properties: {
                    meal: { type: 'string', enum: Meal.values() },
                    title: { type: 'string', description: 'Nom du plat, court.' },
                    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['food', 'quantity'], properties: { food: { type: 'string' }, quantity: { type: 'string', description: 'En grammes ou en unités : « 120 g », « 2 œufs ».' } } } },
                    steps: { type: 'array', description: '2 à 5 étapes courtes, vide si rien à cuisiner.', items: { type: 'string' } },
                    minutes: { type: 'integer', description: 'Temps de préparation.' },
                    ...MACROS,
                },
            },
        },
        ...MACROS,
        shopping: { type: 'array', description: 'Liste de courses de la journée, regroupée.', items: { type: 'object', additionalProperties: false, required: ['item', 'quantity'], properties: { item: { type: 'string' }, quantity: { type: 'string' } } } },
        tips: { type: 'array', description: '1 à 3 conseils courts, concrets, adaptés à la personne.', items: { type: 'string' } },
    },
} as const;

export type MealPlan = {
    summary: string;
    meals: { meal: string; title: string; items: { food: string; quantity: string }[]; steps: string[]; minutes: number; kcal: number; protein: number; carbs: number; fat: number }[];
    kcal: number; protein: number; carbs: number; fat: number;
    shopping: { item: string; quantity: string }[];
    tips: string[];
    day: string;
    created_at: string;
};

export type PlanOptions = { day: 'entrainement' | 'repos'; note?: string | null };

/** A day of meals that fits the needs and the preferences (diet, allergies, budget, time to cook), kept for the page. */
export async function planMeals(options: PlanOptions): Promise<MealPlan> {
    const needs = await dailyNeeds();
    const prefs = await getNutritionPrefs();
    const target = needs.kcal
        ? `${needs.kcal} kcal, ${needs.protein} g de protéines, ${needs.carbs} g de glucides, ${needs.fat} g de lipides (à 5 % près)`
        : `${needs.protein} g de protéines ; les calories sont inconnues (profil incomplet) : vise des portions d'adulte modérément actif`;
    const request = [
        `Prépare-moi les repas d'une journée ${options.day === 'entrainement' ? `avec séance de musculation vers ${getSchedule().time} (place les glucides autour de la séance)` : 'de repos'}.`,
        `Objectif de la journée : ${target}.`,
        `${prefs.meals_per_day} repas ou collations (parmi : ${Meal.values().join(', ')}).`,
        `Alimentation : ${Diet.getLabel(prefs.diet) ?? prefs.diet}.`,
        prefs.allergies ? `Allergies ou intolérances, à exclure absolument : ${prefs.allergies}.` : '',
        prefs.dislikes ? `Aliments que je n'aime pas : ${prefs.dislikes}.` : '',
        `Budget : ${FoodBudget.getLabel(prefs.budget) ?? prefs.budget}. ${prefs.cook_minutes} minutes de cuisine maximum par repas.`,
        options.note ? `Précision : ${String(options.note).slice(0, 300)}` : '',
        'Produits simples qu\'on trouve en supermarché en France. Quantités en grammes cuits ou crus (précise). Valeurs nutritionnelles de la table Ciqual. Les totaux doivent être la somme des repas.',
    ].filter(Boolean).join('\n');
    const answer = await structuredAnswer('nutrition', request, PLAN_SCHEMA as unknown as Record<string, unknown>, 8000) as Omit<MealPlan, 'day' | 'created_at'>;
    const plan: MealPlan = { ...answer, meals: (answer.meals ?? []).slice(0, 6), shopping: (answer.shopping ?? []).slice(0, 40), tips: (answer.tips ?? []).slice(0, 3), day: options.day, created_at: now() };
    await db('user_settings').insert({ user_id: uid(), key: 'meal_plan', value: JSON.stringify(plan) }).onConflict(['user_id', 'key']).merge();
    return plan;
}

export async function lastMealPlan(): Promise<MealPlan | null> {
    const row = await db('user_settings').where({ user_id: uid(), key: 'meal_plan' }).first('value');
    try { return row ? JSON.parse(row.value) as MealPlan : null; } catch { return null; }
}

const fr = (n: number) => Math.round(Number(n) || 0).toLocaleString('fr-FR');
const macros = (m: { protein: number; carbs: number; fat: number }) => `P ${fr(m.protein)} g · G ${fr(m.carbs)} g · L ${fr(m.fat)} g`;

/** The estimate of a meal, for the confirmation of the AI action. */
export function estimateHtml(estimate: MealEstimate): string {
    return `<div class="np">
        <div class="np-total"><span class="np-kcal">${fr(estimate.kcal)} kcal</span><span class="np-macros">${macros(estimate)}</span></div>
        <div class="np-block">${estimate.items.map((item) => `<div class="np-row"><span class="np-food">${e(item.food)}</span><span class="np-qty">${e(item.quantity)}</span><span class="np-num">${fr(item.kcal)} kcal</span></div>`).join('')}</div>
        ${estimate.note ? ui.callout({ heading: 'Estimation incertaine', description: e(estimate.note), color: 'warning', icon: 'o-exclamation-triangle' }) : ''}
    </div>`;
}

/** A meal plan as cards: one per meal, with ingredients, steps and figures; then the shopping list. */
export function mealPlanHtml(plan: MealPlan): string {
    const meals = plan.meals.map((meal) => `<div class="np-meal">
        <div class="np-meal-head">
            <div><div class="np-meal-kind">${e(Meal.getLabel(meal.meal) ?? meal.meal)}${meal.minutes ? ` · ${fr(meal.minutes)} min` : ''}</div><div class="np-meal-title">${e(meal.title)}</div></div>
            ${ui.badge({ color: 'gray' }, `${fr(meal.kcal)} kcal`)}
        </div>
        <div class="np-macros">${macros(meal)}</div>
        <ul class="np-items">${meal.items.map((item) => `<li><span>${e(item.food)}</span><span class="np-qty">${e(item.quantity)}</span></li>`).join('')}</ul>
        ${meal.steps.length ? `<details class="np-steps"><summary>Préparation</summary><ol>${meal.steps.map((step) => `<li>${e(step)}</li>`).join('')}</ol></details>` : ''}
    </div>`).join('');
    return `<div class="np">
        <div class="np-total"><span class="np-kcal">${fr(plan.kcal)} kcal</span><span class="np-macros">${macros(plan)}</span><span class="np-day">${plan.day === 'entrainement' ? 'Jour d\'entraînement' : 'Jour de repos'}</span></div>
        <p class="np-summary">${e(plan.summary)}</p>
        <div class="np-meals">${meals}</div>
        ${plan.tips.length ? ui.callout({ heading: 'Conseils', description: plan.tips.map((tip) => e(tip)).join('<br>'), color: 'info', icon: 'o-light-bulb' }) : ''}
        ${plan.shopping.length ? `<details class="np-steps np-shopping"><summary>Liste de courses (${plan.shopping.length})</summary><ul class="np-items">${plan.shopping.map((item) => `<li><span>${e(item.item)}</span><span class="np-qty">${e(item.quantity)}</span></li>`).join('')}</ul></details>` : ''}
    </div>`;
}
