// Meal plans: from one meal (only tonight's dinner) to a whole week. The server sets the target of each meal from the
// needs (and, for today, from what is already in the food log); the AI composes the dishes from the food table (search
// tool), and the server computes every figure and the shopping list. A plan of several days takes a minute or two: it is
// prepared in the background and the account is told (bell, and phone notification) when it is ready.
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { Notification } from '@navette-js/panels';
import { e, ui } from '@navette-js/support/ui';
import { notificationStore } from './aiAccess.ts';
import { toolAnswer } from './coach.ts';
import { uid, withUser } from './context.ts';
import { db, mine } from './database.ts';
import { Diet, FoodBudget, Meal } from './enums.ts';
import { searchForAi, type Values } from './foods.ts';
import { now } from './gym.ts';
import { addFood, dailyNeeds, dayTotals, getNutritionPrefs } from './nutrition.ts';
import { figuresOf, type EstimateItem } from './nutritionAi.ts';
import { today } from './protein.ts';
import { sendPush } from './push.ts';
import { AiLimitError } from './quota.ts';
import { getSchedule } from './settings.ts';

export type PlanOptions = { start: string; days: number; meals: string[]; eaten: boolean; batch: boolean; note?: string | null };
export type PlannedMeal = { meal: string; title: string; minutes: number; steps: string[]; leftover: boolean; items: EstimateItem[]; target: Values; logged: boolean } & Values;
export type PlannedDay = { date: string; training: boolean; meals: PlannedMeal[] } & Values;
export type MealPlan = { version: 2; created_at: string; options: PlanOptions; summary: string; tips: string[]; days: PlannedDay[]; shopping: { name: string; grams: number }[] };
export type PlanJob = { status: 'running' | 'error'; started_at: string; message?: string };

/** Share of the day's energy for each meal, when the day has 3 main meals and a snack. */
const SHARES: Record<string, number> = { petit_dejeuner: 0.25, dejeuner: 0.35, collation: 0.1, diner: 0.3 };
const WEEKDAYS = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'];
const MAX_DAYS = 7;

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayName = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const round = (v: Values): Values => ({
    kcal: v.kcal === null ? null : Math.round(v.kcal),
    protein: v.protein === null ? null : Math.round(v.protein),
    carbs: v.carbs === null ? null : Math.round(v.carbs),
    fat: v.fat === null ? null : Math.round(v.fat),
});
const scaleValues = (v: Values, f: number): Values => ({ kcal: v.kcal === null ? null : v.kcal * f, protein: v.protein === null ? null : v.protein * f, carbs: v.carbs === null ? null : v.carbs * f, fat: v.fat === null ? null : v.fat * f });

/** The options made safe: dates, a known meal list, at most a week. */
export function normalizeOptions(input: Partial<PlanOptions>): PlanOptions {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(input.start ?? '')) && String(input.start) >= today() ? String(input.start) : today();
    const meals = Meal.values().filter((meal) => (input.meals ?? []).includes(meal));
    return {
        start,
        days: Math.min(MAX_DAYS, Math.max(1, Math.round(Number(input.days) || 1))),
        meals: meals.length ? meals : Meal.values(),
        eaten: input.eaten !== false,
        batch: Boolean(input.batch),
        note: input.note ? String(input.note).slice(0, 300) : null,
    };
}

/** The target of each planned meal: a share of the day's needs; today, a share of what is left after the food log. */
export async function mealTargets(options: PlanOptions): Promise<{ date: string; training: boolean; meals: { meal: string; target: Values }[] }[]> {
    const needs = await dailyNeeds();
    const prefs = await getNutritionPrefs();
    const day: Values = { kcal: needs.kcal, protein: needs.protein, carbs: needs.carbs, fat: needs.fat };
    // Shares over the meals the account usually eats (no snack below 4 meals a day).
    const usual = prefs.meals_per_day >= 4 ? Meal.values() : Meal.values().filter((meal) => meal !== 'collation');
    const total = usual.reduce((sum, meal) => sum + SHARES[meal], 0);
    const share = (meal: string) => SHARES[meal] / total;
    const training = new Set(getSchedule().days);
    const out = [];
    for (let i = 0; i < options.days; i++) {
        const date = addDays(options.start, i);
        let meals = options.meals.map((meal) => ({ meal, target: round(scaleValues(day, share(meal))) }));
        if (date === today() && options.eaten) {
            // Today: what is left of the day, shared between the meals asked, in proportion of their usual share.
            // The usual meals that are neither asked nor logged yet will still be eaten: their share is kept for them.
            const eaten = await dayTotals(date);
            const logged = new Set((await mine('food_entries').where('date', date).whereNotNull('meal').distinct('meal').pluck('meal')) as string[]);
            const kept = usual.filter((meal) => !options.meals.includes(meal) && !logged.has(meal)).reduce((sum, meal) => sum + share(meal), 0);
            const rest = (target: number | null, done: number) => (target === null ? null : Math.max(0, target * (1 - kept) - done));
            const left: Values = { kcal: rest(day.kcal, eaten.kcal), protein: rest(day.protein, eaten.protein), carbs: rest(day.carbs, eaten.carbs), fat: rest(day.fat, eaten.fat) };
            const asked = options.meals.reduce((sum, meal) => sum + SHARES[meal], 0);
            meals = options.meals.map((meal) => ({ meal, target: round(scaleValues(left, SHARES[meal] / asked)) }));
        }
        out.push({ date, training: training.has(WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]), meals });
    }
    return out;
}

const PLAN_SYSTEM = `Tu composes des repas pour un pratiquant de musculation, dans un journal alimentaire français. Tu ne calcules pas les valeurs nutritionnelles de mémoire : pour chaque ingrédient, tu cherches l'aliment avec l'outil search_foods (table Ciqual de l'Anses, plus les aliments et recettes de l'utilisateur) et tu donnes sa référence et son poids en grammes. Le serveur calcule les valeurs et les compare à l'objectif de chaque repas.

Règles :
- Respecte l'objectif de chaque repas (calories et protéines surtout) à 10 % près : ajuste les grammes en conséquence, avec les valeurs pour 100 g renvoyées par la recherche.
- Cherche plusieurs ingrédients à la fois (plusieurs appels search_foods dans le même tour), et ne cherche pas deux fois le même.
- Choisis l'état réel de l'ingrédient tel qu'il est pesé : pâtes ou riz cuits, viande cuite, légumes crus ou cuits. Les poids sont ceux de l'aliment choisi.
- Produits simples de supermarché en France, plats variés d'un jour à l'autre, préparation courte.
- ref = null seulement si rien ne correspond dans la base ; donne alors des valeurs pour 100 g réalistes.`;

const ITEM = {
    type: 'object', additionalProperties: false,
    required: ['food', 'ref', 'grams', 'kcal_100g', 'protein_100g', 'carbs_100g', 'fat_100g'],
    properties: {
        food: { type: 'string', description: 'Nom court de l\'ingrédient.' },
        ref: { type: ['string', 'null'], description: 'Référence de search_foods (ciqual:…, mine:…, recipe:…), ou null.' },
        grams: { type: 'number' },
        kcal_100g: { type: ['number', 'null'], description: 'Seulement si ref est null, sinon null.' },
        protein_100g: { type: ['number', 'null'] },
        carbs_100g: { type: ['number', 'null'] },
        fat_100g: { type: ['number', 'null'] },
    },
} as const;

const PLAN_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['summary', 'tips', 'days'],
    properties: {
        summary: { type: 'string', description: 'Une phrase : l\'idée de ces repas.' },
        tips: { type: 'array', items: { type: 'string' }, description: '1 à 3 conseils courts et concrets (préparation à l\'avance, conservation).' },
        days: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false, required: ['date', 'meals'],
                properties: {
                    date: { type: 'string', description: 'AAAA-MM-JJ, comme dans la demande.' },
                    meals: {
                        type: 'array',
                        items: {
                            type: 'object', additionalProperties: false,
                            required: ['meal', 'title', 'minutes', 'steps', 'leftover', 'items'],
                            properties: {
                                meal: { type: 'string', enum: Meal.values() },
                                title: { type: 'string', description: 'Nom du plat, court.' },
                                minutes: { type: 'integer', description: 'Temps de préparation (0 pour des restes à réchauffer).' },
                                steps: { type: 'array', items: { type: 'string' }, description: '2 à 5 étapes courtes, vide si rien à cuisiner.' },
                                leftover: { type: 'boolean', description: 'true si c\'est le reste d\'un plat cuisiné un jour précédent.' },
                                items: { type: 'array', items: ITEM },
                            },
                        },
                    },
                },
            },
        },
    },
} as const;

const searchTool = betaTool({
    name: 'search_foods',
    description: 'Cherche un aliment dans la table Ciqual (Anses) et dans les aliments et recettes de l\'utilisateur. Renvoie une ligne par résultat : référence | nom | valeurs pour 100 g | portions courantes.',
    strict: true,
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    run: async ({ query }) => searchForAi(String(query).slice(0, 80)),
});

const fr = (n: number | null) => (n === null ? '?' : Math.round(n).toLocaleString('fr-FR'));

/** The request sent to the AI: the person's preferences and the list of meals to compose, each with its target. */
async function planRequest(options: PlanOptions, slots: Awaited<ReturnType<typeof mealTargets>>): Promise<string> {
    const prefs = await getNutritionPrefs();
    const time = getSchedule().time;
    const lines = slots.map((slot) => `- ${slot.date} (${dayName(slot.date)}${slot.training ? `, séance de musculation vers ${time} : glucides autour de la séance` : ', jour de repos'}) : ${slot.meals
        .map((m) => `${Meal.getLabel(m.meal)} ≈ ${m.target.kcal === null ? 'une portion normale d\'adulte modérément actif (calories inconnues : profil incomplet)' : `${fr(m.target.kcal)} kcal`} et ${fr(m.target.protein)} g de protéines`).join(' ; ')}`);
    return [
        `Compose ces repas${slots.length > 1 ? ` pour ${slots.length} jours` : ''} :`,
        ...lines,
        `Alimentation : ${Diet.getLabel(prefs.diet) ?? prefs.diet}.`,
        prefs.allergies ? `Allergies ou intolérances, à exclure absolument : ${prefs.allergies}.` : '',
        prefs.dislikes ? `Aliments que je n'aime pas : ${prefs.dislikes}.` : '',
        `Budget : ${FoodBudget.getLabel(prefs.budget) ?? prefs.budget}. ${prefs.cook_minutes} minutes de cuisine maximum par repas.`,
        options.batch && slots.length > 1 ? 'Je veux cuisiner moins souvent : au moins la moitié des repas à partir du deuxième jour sont les restes d\'un plat cuisiné en double la veille (leftover = true, mêmes ingrédients et mêmes grammes que le plat d\'origine, minutes = 0, steps vide). Indique dans les étapes du plat d\'origine de cuire deux portions.' : '',
        options.note ? `Précision : ${options.note}` : '',
        'Réponds avec exactement ces jours et ces repas, dans cet ordre.',
    ].filter(Boolean).join('\n');
}

/** Composes the plan (AI), computes its figures and shopping list, and keeps it as the account's current plan. */
export async function generateMealPlan(input: Partial<PlanOptions>): Promise<MealPlan> {
    const options = normalizeOptions(input);
    const slots = await mealTargets(options);
    const count = slots.reduce((sum, slot) => sum + slot.meals.length, 0);
    const answer = await toolAnswer('nutrition', PLAN_SYSTEM, await planRequest(options, slots), [searchTool], PLAN_SCHEMA as unknown as Record<string, unknown>,
        Math.min(32000, 3000 + count * 900), Math.min(12, 4 + options.days)) as any;
    const plan = await buildPlan(options, slots, answer);
    await savePlan(plan);
    return plan;
}

/** The plan from the AI's answer: only the days and meals asked, each with figures computed from the food table. */
export async function buildPlan(options: PlanOptions, slots: Awaited<ReturnType<typeof mealTargets>>, answer: any): Promise<MealPlan> {
    const days: PlannedDay[] = [];
    for (const slot of slots) {
        const answered = (Array.isArray(answer?.days) ? answer.days : []).find((d: any) => d?.date === slot.date);
        const meals: PlannedMeal[] = [];
        for (const wanted of slot.meals) {
            const raw = (Array.isArray(answered?.meals) ? answered.meals : []).find((m: any) => m?.meal === wanted.meal);
            if (!raw) continue;
            const figures = await figuresOf({ items: raw.items }, String(raw.title ?? ''));
            meals.push({
                meal: wanted.meal, title: String(raw.title ?? Meal.getLabel(wanted.meal)).slice(0, 80), minutes: Math.max(0, Math.round(Number(raw.minutes) || 0)),
                steps: (Array.isArray(raw.steps) ? raw.steps : []).slice(0, 6).map((s: unknown) => String(s).slice(0, 200)),
                leftover: Boolean(raw.leftover), items: figures.items, target: wanted.target, logged: false,
                kcal: figures.kcal, protein: figures.protein, carbs: figures.carbs, fat: figures.fat,
            });
        }
        const sum = (key: keyof Values) => meals.reduce((total, meal) => total + (meal[key] ?? 0), 0);
        days.push({ date: slot.date, training: slot.training, meals, kcal: Math.round(sum('kcal')), protein: Math.round(sum('protein')), carbs: Math.round(sum('carbs')), fat: Math.round(sum('fat')) });
    }
    if (!days.some((day) => day.meals.length)) throw new Error('L\'IA n\'a composé aucun repas.');
    const plan: MealPlan = {
        version: 2, created_at: now(), options,
        summary: String(answer?.summary ?? '').slice(0, 300),
        tips: (Array.isArray(answer?.tips) ? answer.tips : []).slice(0, 3).map((t: unknown) => String(t).slice(0, 200)),
        days, shopping: shoppingList(days),
    };
    return plan;
}

/** Every ingredient of the plan, added up by food, heaviest first. */
export function shoppingList(days: PlannedDay[]): { name: string; grams: number }[] {
    const totals = new Map<string, { name: string; grams: number }>();
    for (const day of days) for (const meal of day.meals) for (const item of meal.items) {
        const key = item.ref ?? item.name.toLowerCase();
        const entry = totals.get(key) ?? { name: item.name, grams: 0 };
        entry.grams += item.grams;
        totals.set(key, entry);
    }
    return [...totals.values()].map((entry) => ({ ...entry, grams: Math.round(entry.grams) })).sort((a, b) => b.grams - a.grams);
}

export async function savePlan(plan: MealPlan): Promise<void> {
    await db('user_settings').insert({ user_id: uid(), key: 'meal_plan', value: JSON.stringify(plan) }).onConflict(['user_id', 'key']).merge();
}

/** The current plan (plans of the previous version are not shown anymore). */
export async function lastMealPlan(): Promise<MealPlan | null> {
    const row = await db('user_settings').where({ user_id: uid(), key: 'meal_plan' }).first('value');
    try {
        const plan = row ? JSON.parse(row.value) : null;
        return plan?.version === 2 ? plan as MealPlan : null;
    } catch { return null; }
}

/** Adds one planned meal to the food log (on its day, one line per food) and marks it as added. */
export async function logPlannedMeal(dayIndex: number, mealIndex: number): Promise<PlannedMeal> {
    const plan = await lastMealPlan();
    const day = plan?.days[dayIndex];
    const meal = day?.meals[mealIndex];
    if (!plan || !day || !meal) throw new Error('Ce repas n\'est plus dans ton plan.');
    if (meal.logged) throw new Error('Ce repas est déjà dans ton journal.');
    for (const item of meal.items) {
        const id = await addFood({ label: `${item.name}, ${Math.round(item.grams)} g`.slice(0, 120), meal: meal.meal, kcal: item.kcal, protein: item.protein, carbs: item.carbs, fat: item.fat, estimated: item.source === 'estimate', date: day.date });
        if (item.ref) await mine('food_entries').where('id', id).update({ food_ref: item.ref, quantity: item.grams, unit: 'g' });
    }
    meal.logged = true;
    await savePlan(plan);
    return meal;
}

// ---------- Background preparation ----------

const JOB_KEY = 'meal_plan_job';
const STALE_MS = 10 * 60 * 1000;

export async function planJob(userId: number = uid()): Promise<PlanJob | null> {
    const row = await db('user_settings').where({ user_id: userId, key: JOB_KEY }).first('value');
    try {
        const job = row ? JSON.parse(row.value) as PlanJob : null;
        // A preparation that never finished (server restarted): shown as failed.
        if (job?.status === 'running' && Date.now() - Date.parse(job.started_at.replace(' ', 'T') + 'Z') > STALE_MS) return { ...job, status: 'error', message: 'La préparation a été interrompue.' };
        return job;
    } catch { return null; }
}

const setJob = (userId: number, job: PlanJob | null) => job
    ? db('user_settings').insert({ user_id: userId, key: JOB_KEY, value: JSON.stringify(job) }).onConflict(['user_id', 'key']).merge()
    : db('user_settings').where({ user_id: userId, key: JOB_KEY }).delete();

/**
 * Starts preparing a plan without waiting for it. The page shows it as in progress; the bell and the phone tell when it
 * is ready (or failed). Returns false when one is already being prepared.
 */
export async function startMealPlan(input: Partial<PlanOptions>, run: (options: Partial<PlanOptions>) => Promise<MealPlan> = generateMealPlan): Promise<boolean> {
    const userId = uid();
    if ((await planJob(userId))?.status === 'running') return false;
    await setJob(userId, { status: 'running', started_at: now() });
    void withUser(userId, async () => {
        try {
            const plan = await run(input);
            await setJob(userId, null);
            const count = plan.days.reduce((sum, day) => sum + day.meals.length, 0);
            const body = `${count} repas${plan.days.length > 1 ? ` sur ${plan.days.length} jours` : ''}, avec la liste de courses.`;
            await Notification.make().success().title('Tes repas sont prêts').body(body).icon('o-calendar-days')
                .actions([{ label: 'Voir mes repas', url: '/app/nutrition', button: true, markAsRead: true }])
                .sendToDatabase(notificationStore, userId);
            await sendPush(userId, { title: 'Tes repas sont prêts', body, url: '/app/nutrition' }).catch(() => 0);
        } catch (error) {
            console.error('Plan de repas :', error);
            const message = error instanceof AiLimitError ? error.message : 'L\'IA n\'a pas pu préparer tes repas. Réessaie dans un instant.';
            await setJob(userId, { status: 'error', started_at: now(), message });
            await Notification.make().danger().title('Repas non préparés').body(message)
                .sendToDatabase(notificationStore, userId).catch(() => undefined);
        }
    });
    return true;
}

export async function clearPlanJob(): Promise<void> {
    await setJob(uid(), null);
}

// ---------- Display ----------

const n = (v: number | null) => (v === null ? '?' : Math.round(v).toLocaleString('fr-FR'));
const macroText = (v: Values) => `P ${n(v.protein)} g · G ${n(v.carbs)} g · L ${n(v.fat)} g`;

export const planDayTitle = (day: PlannedDay) => `${dayName(day.date).replace(/^./, (c) => c.toUpperCase())}${day.training ? ' · séance' : ''}`;

/** One planned meal as a card: its figures against its target, the ingredients (with their source) and the steps. */
export function plannedMealHtml(meal: PlannedMeal): string {
    const gap = meal.target.kcal ? Math.round(((meal.kcal ?? 0) - meal.target.kcal) / meal.target.kcal * 100) : null;
    const source = (item: EstimateItem) => (item.source === 'estimate' ? 'estimé' : item.source === 'ciqual' ? 'Ciqual' : item.source === 'recipe' ? 'ta recette' : 'ton aliment');
    return `<div class="np-meal${meal.logged ? ' is-logged' : ''}">
        <div class="np-meal-head">
            <div><div class="np-meal-kind">${e(Meal.getLabel(meal.meal) ?? meal.meal)}${meal.leftover ? ' · reste de la veille' : meal.minutes ? ` · ${n(meal.minutes)} min` : ''}${meal.logged ? ' · dans ton journal' : ''}</div><div class="np-meal-title">${e(meal.title)}</div></div>
            ${ui.badge({ color: 'gray' }, `${n(meal.kcal)} kcal`)}
        </div>
        <div class="np-macros">${macroText(meal)}${meal.target.kcal ? ` · objectif ${n(meal.target.kcal)} kcal${gap !== null && Math.abs(gap) > 10 ? ` (${gap > 0 ? '+' : ''}${gap} %)` : ''}` : ''}</div>
        <ul class="np-items">${meal.items.map((item) => `<li><span>${e(item.name)}<span class="np-src">${source(item)}</span></span><span class="np-qty">${n(item.grams)} g</span></li>`).join('')}</ul>
        ${meal.steps.length ? `<details class="np-steps"><summary>Préparation</summary><ol>${meal.steps.map((step) => `<li>${e(step)}</li>`).join('')}</ol></details>` : ''}
    </div>`;
}

/** The day's total against its needs. */
export function planDayTotalHtml(day: PlannedDay): string {
    return `<div class="np-total"><span class="np-kcal">${n(day.kcal)} kcal</span><span class="np-macros">${macroText(day)}</span></div>`;
}

/** The shopping list of the whole plan. */
export function shoppingHtml(plan: MealPlan): string {
    return `<ul class="np-items">${plan.shopping.map((item) => `<li><span>${e(item.name)}</span><span class="np-qty">${item.grams >= 1000 ? `${(Math.round(item.grams / 100) / 10).toLocaleString('fr-FR')} kg` : `${n(item.grams)} g`}</span></li>`).join('')}</ul>
        <p class="np-summary">Poids tels qu'utilisés dans les recettes : cuits ou crus selon l'ingrédient. Les pâtes et le riz prennent environ 2,5 fois leur poids à la cuisson.</p>`;
}