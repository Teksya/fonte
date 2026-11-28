// Protein of the day (grams eaten today against a daily goal): the quick entry of the dashboard. Entries are rows of the
// food log (food_entries, see src/nutrition.ts) with protein only.
import { db, mine } from './database.ts';
import { uid } from './context.ts';
import { now, TIMEZONE } from './gym.ts';

/** Today's date in the app's time zone (YYYY-MM-DD). */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date());

/** Protein per kg of body weight, by goal: more when losing fat (to keep the muscle), less to simply stay in shape. */
export function proteinPerKg(goal: string | null | undefined): number {
    return goal === 'perte' ? 2 : goal === 'muscle' || goal === 'force' ? 1.8 : 1.6;
}

/** Grams per day for a weight and a goal, rounded to 5 g. */
export const proteinFor = (weightKg: number, goal: string | null | undefined) => Math.round((weightKg * proteinPerKg(goal)) / 5) * 5;

/**
 * Daily goal in grams: the one typed in Réglages, else computed from the last body weight and the goal of the profile,
 * so it follows the weight; else 120 g.
 */
export async function proteinGoal(): Promise<{ grams: number; custom: boolean }> {
    const row = await db('user_settings').where({ user_id: uid(), key: 'protein_goal' }).first('value');
    const custom = Number(row?.value);
    if (custom > 0) return { grams: Math.round(custom), custom: true };
    const last = await mine('body_metrics').whereNotNull('weight_kg').orderBy('date', 'desc').first('weight_kg');
    if (!last?.weight_kg) return { grams: 120, custom: false };
    // Read here rather than through profile.ts, which imports this file.
    const profile = await db('user_settings').where({ user_id: uid(), key: 'profile' }).first('value');
    let goal: string | null = null;
    try { goal = profile ? JSON.parse(profile.value)?.goal ?? null : null; } catch { /* no goal */ }
    return { grams: proteinFor(Number(last.weight_kg), goal), custom: false };
}

export async function setProteinGoal(grams: number | null): Promise<void> {
    const value = grams && grams > 0 ? String(Math.min(400, Math.round(grams))) : '';
    await db('user_settings').insert({ user_id: uid(), key: 'protein_goal', value }).onConflict(['user_id', 'key']).merge();
}

export async function addProtein(grams: number, label: string | null = null): Promise<void> {
    const amount = Math.round(Number(grams));
    if (!(amount > 0) || amount > 300) throw new Error('Quantité entre 1 et 300 g.');
    await mine('food_entries').insert({ date: today(), label: label ? String(label).slice(0, 80) : 'Protéines', protein: amount, created_at: now() });
}

/** Removes the last entry of today's food log (to undo a mistake). */
export async function undoProtein(): Promise<boolean> {
    const last = await mine('food_entries').where('date', today()).orderBy('id', 'desc').first('id');
    if (!last) return false;
    await mine('food_entries').where('id', last.id).delete();
    return true;
}

export async function proteinToday() {
    const rows: { protein: number | null; label: string }[] = await mine('food_entries').where('date', today()).whereNotNull('protein').orderBy('id').select('protein', 'label');
    const entries = rows.map((row) => ({ grams: Math.round(Number(row.protein)), label: row.label }));
    const goal = await proteinGoal();
    return { total: entries.reduce((sum, entry) => sum + entry.grams, 0), goal: goal.grams, custom: goal.custom, entries };
}
