// The AI for nutrition: estimating a meal described in words, and preparing a day of meals that fits the needs and
// preferences. Both answer in a JSON shape (structured output), shown with Navette's components.
import { e, ui } from '@navette-js/support/ui';
import { uid } from './context.ts';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { structuredAnswer, toolAnswer } from './coach.ts';
import { amountOf, foodChoice, searchForAi } from './foods.ts';
import { db, mine } from './database.ts';
import { Diet, FoodBudget, Meal } from './enums.ts';
import { now } from './gym.ts';
import { addFood, dailyNeeds, getNutritionPrefs } from './nutrition.ts';
import { getSchedule } from './settings.ts';

const MACROS = {
    kcal: { type: 'integer' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
} as const;

// ---------- Estimating a meal: the AI understands, the food table gives the figures ----------

const ESTIMATE_SYSTEM = `Tu aides à noter un repas dans un journal alimentaire français. Tu ne calcules pas les valeurs nutritionnelles de mémoire : tu retrouves chaque aliment dans la base avec l'outil search_foods (table Ciqual de l'Anses, plus les aliments et recettes de l'utilisateur), puis tu donnes sa référence et son poids en grammes ; le serveur fait le calcul.

Règles :
- Découpe le repas en aliments simples, comme dans la table : « 2 œufs en omelette » donne une omelette (ou des œufs et une matière grasse), « pâtes bolognaise » donne des pâtes cuites et une sauce bolognaise.
- Cherche plusieurs aliments en même temps (plusieurs appels search_foods dans le même tour). Formule les recherches comme la table : nom simple, état (« cuit », « cru »), sans marque.
- Choisis l'entrée qui correspond vraiment (cuit ou cru, avec ou sans matière grasse). Les recettes et aliments de l'utilisateur passent avant la table quand ils correspondent.
- Les poids sont ceux de l'aliment tel qu'il est choisi (pâtes cuites : poids cuit). Une quantité non donnée : une portion réaliste d'adulte ; utilise les portions indiquées par la recherche (1 œuf = 50 g).
- Seulement si rien ne correspond dans la base : ref = null, et donne toi-même des valeurs pour 100 g réalistes.`;

const ESTIMATE_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['label', 'items', 'note'],
    properties: {
        label: { type: 'string', description: 'Nom court du repas, 40 caractères maximum.' },
        items: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false,
                required: ['food', 'ref', 'grams', 'kcal_100g', 'protein_100g', 'carbs_100g', 'fat_100g'],
                properties: {
                    food: { type: 'string', description: 'L\'aliment tel que l\'utilisateur l\'a décrit : « 2 œufs », « assiette de pâtes ».' },
                    ref: { type: ['string', 'null'], description: 'Référence trouvée avec search_foods (ciqual:…, mine:…, recipe:…), null si rien ne correspond.' },
                    grams: { type: 'number', description: 'Poids mangé, en grammes.' },
                    kcal_100g: { type: ['number', 'null'], description: 'Seulement si ref est null : valeurs estimées pour 100 g. Sinon null.' },
                    protein_100g: { type: ['number', 'null'] },
                    carbs_100g: { type: ['number', 'null'] },
                    fat_100g: { type: ['number', 'null'] },
                },
            },
        },
        note: { type: ['string', 'null'], description: 'Une phrase si une quantité est très incertaine, sinon null.' },
    },
} as const;

export type EstimateItem = { food: string; name: string; ref: string | null; grams: number; kcal: number; protein: number; carbs: number; fat: number; source: 'ciqual' | 'mine' | 'recipe' | 'estimate' };
export type MealEstimate = { label: string; items: EstimateItem[]; kcal: number; protein: number; carbs: number; fat: number; note: string | null };

const searchFoodsTool = betaTool({
    name: 'search_foods',
    description: 'Cherche un aliment dans la table Ciqual (Anses) et dans les aliments et recettes de l\'utilisateur. Renvoie une ligne par résultat : référence | nom | valeurs pour 100 g | portions courantes.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Nom simple de l\'aliment, en français : « omelette », « riz blanc cuit ».' } },
        required: ['query'],
        additionalProperties: false,
    },
    run: async ({ query }) => searchForAi(String(query).slice(0, 80)),
});

const n0 = (value: unknown) => Math.max(0, Math.round(Number(value) || 0));
const n1 = (value: unknown) => Math.max(0, Math.round((Number(value) || 0) * 10) / 10);

/** The figures of the AI's answer: from the food table when it found the food, from its own estimate otherwise. */
export async function figuresOf(answer: { label?: unknown; items?: unknown; note?: unknown }, fallbackLabel: string): Promise<MealEstimate> {
    const items: EstimateItem[] = [];
    for (const raw of (Array.isArray(answer.items) ? answer.items : []).slice(0, 15) as any[]) {
        const grams = Math.min(3000, Math.max(0, Number(raw?.grams) || 0));
        if (!grams) continue;
        const choice = raw?.ref ? await foodChoice(String(raw.ref)) : null;
        if (choice?.per100) {
            const amount = amountOf(choice, grams, 'g');
            items.push({ food: String(raw.food ?? choice.name).slice(0, 80), name: choice.name, ref: choice.ref, grams, kcal: n0(amount.values.kcal), protein: n1(amount.values.protein), carbs: n1(amount.values.carbs), fat: n1(amount.values.fat), source: choice.kind });
        } else {
            const f = grams / 100;
            items.push({ food: String(raw?.food ?? 'Aliment').slice(0, 80), name: String(raw?.food ?? 'Aliment').slice(0, 80), ref: null, grams, kcal: n0(Number(raw?.kcal_100g) * f), protein: n1(Number(raw?.protein_100g) * f), carbs: n1(Number(raw?.carbs_100g) * f), fat: n1(Number(raw?.fat_100g) * f), source: 'estimate' });
        }
    }
    const sum = (key: 'kcal' | 'protein' | 'carbs' | 'fat') => items.reduce((total, item) => total + item[key], 0);
    return {
        label: String(answer.label || fallbackLabel).slice(0, 80),
        items,
        kcal: n0(sum('kcal')), protein: n1(sum('protein')), carbs: n1(sum('carbs')), fat: n1(sum('fat')),
        note: answer.note ? String(answer.note).slice(0, 200) : null,
    };
}

/** Energy and macronutrients of a meal described in words (« une assiette de pâtes bolognaise et un yaourt »). */
export async function estimateMeal(description: string): Promise<MealEstimate> {
    const text = String(description ?? '').trim().slice(0, 600);
    if (!text) throw new Error('Décris ce que tu as mangé.');
    const answer = await toolAnswer('nutrition', ESTIMATE_SYSTEM, `Repas à noter : « ${text} »`, [searchFoodsTool], ESTIMATE_SCHEMA as unknown as Record<string, unknown>, 4000, 5) as any;
    const estimate = await figuresOf(answer ?? {}, text);
    if (!estimate.items.length) throw new Error('L\'IA n\'a reconnu aucun aliment.');
    return estimate;
}

/** Adds an estimate to the log, one line per food (each can be changed or added again later). */
export async function logEstimate(estimate: MealEstimate, meal: string | null, date?: string): Promise<number> {
    for (const item of estimate.items) {
        const id = await addFood({ label: `${item.name}, ${String(Math.round(item.grams))} g`.slice(0, 120), meal, kcal: item.kcal, protein: item.protein, carbs: item.carbs, fat: item.fat, estimated: item.source === 'estimate', date });
        if (item.ref) await mine('food_entries').where('id', id).update({ food_ref: item.ref, quantity: item.grams, unit: 'g' });
    }
    return estimate.items.length;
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
        <div class="np-block">${estimate.items.map((item) => `<div class="np-row"><span class="np-food">${e(item.name)}<span class="np-src">${item.source === 'estimate' ? 'estimé' : item.source === 'ciqual' ? 'Ciqual' : item.source === 'recipe' ? 'ta recette' : 'ton aliment'}</span></span><span class="np-qty">${fr(item.grams)} g</span><span class="np-num">${fr(item.kcal)} kcal</span></div>`).join('')}</div>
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
