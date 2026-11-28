// Nutrition: daily needs computed from the profile (energy and macronutrients), the food log of the day, and the
// preferences used by the AI to estimate meals and prepare meal plans.
import { uid } from './context.ts';
import { db, mine } from './database.ts';
import { now } from './gym.ts';
import { getProfile } from './profile.ts';
import { proteinGoal, today } from './protein.ts';
import { getSchedule } from './settings.ts';

export type NutritionPrefs = {
    activity: string;
    kcal_custom: number | null;
    diet: string;
    allergies: string;
    dislikes: string;
    meals_per_day: number;
    budget: string;
    cook_minutes: number;
};

const DEFAULT_PREFS: NutritionPrefs = { activity: 'assis', kcal_custom: null, diet: 'omnivore', allergies: '', dislikes: '', meals_per_day: 4, budget: 'moyen', cook_minutes: 30 };

export async function getNutritionPrefs(): Promise<NutritionPrefs> {
    const row = await db('user_settings').where({ user_id: uid(), key: 'nutrition' }).first('value');
    try { return { ...DEFAULT_PREFS, ...(row ? JSON.parse(row.value) : {}) }; } catch { return { ...DEFAULT_PREFS }; }
}

export async function setNutritionPrefs(change: Partial<NutritionPrefs>): Promise<NutritionPrefs> {
    const prefs = { ...(await getNutritionPrefs()), ...change };
    prefs.kcal_custom = prefs.kcal_custom && Number(prefs.kcal_custom) >= 1000 ? Math.min(6000, Math.round(Number(prefs.kcal_custom))) : null;
    prefs.meals_per_day = Math.min(6, Math.max(2, Math.round(Number(prefs.meals_per_day) || 4)));
    prefs.cook_minutes = Math.min(120, Math.max(5, Math.round(Number(prefs.cook_minutes) || 30)));
    prefs.allergies = String(prefs.allergies ?? '').slice(0, 300);
    prefs.dislikes = String(prefs.dislikes ?? '').slice(0, 300);
    await db('user_settings').insert({ user_id: uid(), key: 'nutrition', value: JSON.stringify(prefs) }).onConflict(['user_id', 'key']).merge();
    return prefs;
}

/** Physical activity level: the activity outside the gym, plus the training days of the week. */
export function activityFactor(activity: string, trainingDays: number): number {
    const base = activity === 'physique' ? 1.55 : activity === 'debout' ? 1.4 : 1.25;
    return Math.round(Math.min(1.9, base + Math.min(7, trainingDays) * 0.05) * 100) / 100;
}

/** Basal metabolic rate (Mifflin-St Jeor). Without a sex, the mean of both formulas. */
export function basalRate(sex: string | null, weightKg: number, heightCm: number, age: number): number {
    const common = 10 * weightKg + 6.25 * heightCm - 5 * age;
    return Math.round(common + (sex === 'homme' ? 5 : sex === 'femme' ? -161 : -78));
}

/** Change of energy for the goal: a small surplus to build muscle, a moderate deficit to lose fat. */
export const GOAL_ADJUSTMENT: Record<string, number> = { muscle: 0.1, force: 0.05, perte: -0.2, forme: 0, reprise: 0 };

export type Needs = {
    /** What is missing to compute them (sex is not required). */
    missing: string[];
    weight: number | null;
    bmr: number | null;
    factor: number;
    maintenance: number | null;
    kcal: number | null;
    kcalCustom: boolean;
    protein: number;
    fat: number | null;
    carbs: number | null;
    waterL: number | null;
    goal: string | null;
};

const round = (value: number, step: number) => Math.round(value / step) * step;

/** The current user's daily needs, from their profile, last weight and schedule. */
export async function dailyNeeds(): Promise<Needs> {
    const profile = await getProfile();
    const prefs = await getNutritionPrefs();
    const last = await mine('body_metrics').whereNotNull('weight_kg').orderBy('date', 'desc').first('weight_kg');
    const weight = last?.weight_kg ? Number(last.weight_kg) : null;
    const age = profile?.birth_year ? new Date().getFullYear() - Number(profile.birth_year) : null;
    const height = profile?.height_cm ? Number(profile.height_cm) : null;
    const missing = [...(weight ? [] : ['ton poids']), ...(height ? [] : ['ta taille']), ...(age ? [] : ['ton année de naissance'])];
    const factor = activityFactor(prefs.activity, getSchedule().days.length);
    const goal = profile?.goal ?? null;
    const bmr = weight && height && age ? basalRate(profile?.sex ?? null, weight, height, age) : null;
    const maintenance = bmr ? round(bmr * factor, 10) : null;
    // Never below the basal rate: a deeper deficit costs muscle and is not advised without medical follow-up.
    const computed = maintenance && bmr ? Math.max(round(bmr, 10), round(maintenance * (1 + (GOAL_ADJUSTMENT[goal ?? ''] ?? 0)), 10)) : null;
    const kcal = prefs.kcal_custom ?? computed;
    const protein = (await proteinGoal()).grams;
    // Fats: a quarter of the energy (never below 0.6 g per kg); carbohydrates: the rest.
    const fat = kcal ? Math.round(Math.max(kcal * 0.25 / 9, (weight ?? 0) * 0.6)) : null;
    const carbs = kcal && fat !== null ? Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4)) : null;
    const waterL = weight ? Math.round(weight * 0.035 * 10) / 10 : null;
    return { missing, weight, bmr, factor, maintenance, kcal, kcalCustom: Boolean(prefs.kcal_custom), protein, fat, carbs, waterL, goal };
}

/** Reference values for an average adult, moderately active (French public health references, rounded). */
export const AVERAGE_NEEDS = { homme: 2500, femme: 2000 } as const;

// ---------- Food log ----------

export type FoodInput = { label: string; meal?: string | null; kcal?: number | null; protein?: number | null; carbs?: number | null; fat?: number | null; estimated?: boolean; date?: string };

const amount = (value: unknown, max: number) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.round(n * 10) / 10) : null;
};

export async function addFood(input: FoodInput): Promise<number> {
    const label = String(input.label ?? '').trim().slice(0, 120);
    if (!label) throw new Error('Indique ce que tu as mangé.');
    const row = {
        date: input.date ?? today(), meal: input.meal || null, label,
        kcal: amount(input.kcal, 5000) === null ? null : Math.round(amount(input.kcal, 5000)!),
        protein: amount(input.protein, 400), carbs: amount(input.carbs, 800), fat: amount(input.fat, 400),
        estimated: Boolean(input.estimated), created_at: now(),
    };
    if (row.kcal === null && row.protein === null && row.carbs === null && row.fat === null) throw new Error('Indique au moins les calories ou une quantité de protéines, glucides ou lipides.');
    const [id] = await mine('food_entries').insert(row);
    return Number(typeof id === 'object' ? (id as any).id : id);
}

export async function deleteFood(id: number): Promise<void> {
    await mine('food_entries').where('id', id).delete();
}

export type DayTotals = { kcal: number; protein: number; carbs: number; fat: number; entries: number };

export async function dayTotals(date: string = today()): Promise<DayTotals> {
    const row: any = await mine('food_entries').where('date', date)
        .select(db.raw('coalesce(sum(kcal), 0) as kcal'), db.raw('coalesce(sum(protein), 0) as protein'), db.raw('coalesce(sum(carbs), 0) as carbs'), db.raw('coalesce(sum(fat), 0) as fat'), db.raw('count(*) as entries'))
        .first();
    return { kcal: Math.round(Number(row?.kcal ?? 0)), protein: Math.round(Number(row?.protein ?? 0)), carbs: Math.round(Number(row?.carbs ?? 0)), fat: Math.round(Number(row?.fat ?? 0)), entries: Number(row?.entries ?? 0) };
}

/** Average of the last days with something logged (for the coach). */
export async function recentAverage(days = 7): Promise<(DayTotals & { days: number }) | null> {
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const rows: any[] = await mine('food_entries').where('date', '>=', since).groupBy('date')
        .select('date', db.raw('sum(kcal) as kcal'), db.raw('sum(protein) as protein'), db.raw('sum(carbs) as carbs'), db.raw('sum(fat) as fat'));
    if (!rows.length) return null;
    const mean = (key: string) => Math.round(rows.reduce((sum, row) => sum + Number(row[key] ?? 0), 0) / rows.length);
    return { kcal: mean('kcal'), protein: mean('protein'), carbs: mean('carbs'), fat: mean('fat'), entries: rows.length, days: rows.length };
}

/** Lines for the coach: needs, and what was eaten lately. */
export async function nutritionSnapshot(): Promise<string> {
    const needs = await dailyNeeds();
    const prefs = await getNutritionPrefs();
    const lines = [needs.kcal
        ? `- Objectif : ${needs.kcal} kcal par jour (${needs.kcalCustom ? 'choisi par lui' : `maintien estimé ${needs.maintenance} kcal`}), protéines ${needs.protein} g, lipides ${needs.fat} g, glucides ${needs.carbs} g`
        : `- Besoins non calculables : il manque ${needs.missing.join(', ')}. Protéines visées : ${needs.protein} g`];
    lines.push(`- Alimentation : ${prefs.diet}${prefs.allergies ? `, allergies ou intolérances : ${prefs.allergies}` : ''}${prefs.dislikes ? `, n'aime pas : ${prefs.dislikes}` : ''}`);
    const average = await recentAverage(7);
    if (average) lines.push(`- Moyenne des ${average.days} derniers jours notés : ${average.kcal} kcal, ${average.protein} g de protéines, ${average.carbs} g de glucides, ${average.fat} g de lipides`);
    const day = await dayTotals();
    if (day.entries) lines.push(`- Aujourd'hui jusqu'ici : ${day.kcal} kcal, ${day.protein} g de protéines`);
    return lines.join('\n');
}
