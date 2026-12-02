// Food database: the Ciqual table (Anses 2025, values per 100 g), the account's own foods and recipes, usual portions,
// and the computation of what a quantity brings. Every figure shown in the food log comes from here or from a label;
// the AI only estimates what cannot be found.
import { db, mine } from './database.ts';
import { addFood } from './nutrition.ts';
import { today } from './protein.ts';

export const CIQUAL_SOURCE = 'Anses. 2025. Table de composition nutritionnelle des aliments Ciqual (Licence Ouverte 2.0).';

/** Lower case, without accents or punctuation: what the search compares. */
export const searchable = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export type Values = { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };
export type Portion = { key: string; label: string; grams: number };
/** A food or a recipe that can be added: values per 100 g, or per serving for a recipe. */
export type FoodChoice = {
    ref: string;
    name: string;
    kind: 'ciqual' | 'mine' | 'recipe';
    per100: Values | null;
    perServing: Values | null;
    portions: Portion[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const scale = (values: Values, factor: number): Values => ({
    kcal: values.kcal === null ? null : Math.round(values.kcal * factor),
    protein: values.protein === null ? null : round1(values.protein * factor),
    carbs: values.carbs === null ? null : round1(values.carbs * factor),
    fat: values.fat === null ? null : round1(values.fat * factor),
});
const values = (row: any): Values => ({
    kcal: row.kcal === null || row.kcal === undefined ? null : Number(row.kcal),
    protein: row.protein === null || row.protein === undefined ? null : Number(row.protein),
    carbs: row.carbs === null || row.carbs === undefined ? null : Number(row.carbs),
    fat: row.fat === null || row.fat === undefined ? null : Number(row.fat),
});
const number = (n: number) => String(round1(n)).replace('.', ',');

// ---------- Usual portions ----------

/** Portions of everyday foods, so that nobody has to weigh an egg. Matched on the name (lower case, no accents). */
const PORTIONS: { match: RegExp; not?: RegExp; label: string; grams: number }[] = [
    { match: /^oeuf (entier|dur|poche|a la coque|au plat|brouille)|^oeuf$|^oeuf cru|^oeuf de poule/, not: /blanc|jaune|poudre/, label: '1 œuf', grams: 50 },
    { match: /^omelette/, label: 'omelette de 2 œufs', grams: 120 },
    { match: /^oeuf blanc|blanc d oeuf/, label: '1 blanc d\'œuf', grams: 33 },
    { match: /^pain de mie/, label: '1 tranche', grams: 25 },
    { match: /^pain|^baguette/, not: /mie|epices|chapelure/, label: '1 tranche', grams: 30 },
    { match: /^baguette/, label: '1/4 de baguette', grams: 60 },
    { match: /^huile/, label: '1 c. à soupe', grams: 10 },
    { match: /^huile/, label: '1 c. à café', grams: 4 },
    { match: /^beurre/, not: /cacahuete|arachide|amande|cacao/, label: '1 noisette', grams: 10 },
    { match: /^beurre de cacahuete|^beurre d arachide|^puree d arachide/, label: '1 c. à soupe', grams: 15 },
    { match: /^yaourt|^yogourt/, label: '1 pot', grams: 125 },
    { match: /^fromage blanc|^skyr/, label: '1 pot', grams: 100 },
    { match: /^lait/, not: /poudre|concentre|coco/, label: '1 verre (200 ml)', grams: 206 },
    { match: /^lait/, not: /poudre|concentre|coco/, label: '1 bol (300 ml)', grams: 309 },
    { match: /^pomme crue|^pomme pulpe et peau|^pomme$/, label: '1 pomme', grams: 150 },
    { match: /^banane/, not: /seche|chips|plantain/, label: '1 banane', grams: 120 },
    { match: /^orange/, not: /jus/, label: '1 orange', grams: 150 },
    { match: /^kiwi/, label: '1 kiwi', grams: 75 },
    { match: /^jambon/, label: '1 tranche', grams: 40 },
    { match: /^(emmental|comte|cheddar|gouda|mimolette|beaufort|camembert|brie|chevre|roquefort|tomme|raclette|fromage)/, not: /blanc|frais a tartiner/, label: '1 portion', grams: 30 },
    { match: /^(riz|pates|spaghetti|semoule|quinoa|boulgour|lentille|pois chiche|haricot).*cuit/, label: '1 assiette', grams: 200 },
    { match: /^(riz|pates|spaghetti|semoule|quinoa|boulgour|lentille).*(cru|sec)/, label: '1 portion (crue)', grams: 80 },
    { match: /^flocons d avoine|^avoine/, label: '1 bol', grams: 50 },
    { match: /^sucre/, not: /glace|vanill/, label: '1 morceau', grams: 5 },
    { match: /^miel/, label: '1 c. à café', grams: 7 },
    { match: /^confiture/, label: '1 c. à soupe', grams: 15 },
    { match: /^boeuf steak hache|^steak hache/, label: '1 steak haché', grams: 100 },
    { match: /^poulet (filet|blanc|escalope)|^dinde (filet|escalope)/, label: '1 filet', grams: 120 },
    { match: /^pomme de terre/, not: /chips|puree|frite/, label: '1 pomme de terre', grams: 100 },
    { match: /^thon/, label: '1 petite boîte', grams: 100 },
    { match: /^amande|^noix|^noisette|^cajou|^pistache/, not: /lait|beurre|puree|huile/, label: '1 poignée', grams: 25 },
    { match: /^chocolat/, not: /boisson|poudre|lait chocolate/, label: '1 carré', grams: 5 },
];

export function portionsFor(name: string): Portion[] {
    const text = searchable(name);
    const seen = new Set<string>();
    return PORTIONS.filter((p) => p.match.test(text) && !(p.not && p.not.test(text)))
        .filter((p) => (seen.has(p.label) ? false : (seen.add(p.label), true)))
        .map((p, index) => ({ key: `p${index}`, label: p.label, grams: p.grams }));
}

// ---------- Recipes ----------

export async function recipeTotals(recipeId: number): Promise<{ total: Values; perServing: Values; grams: number; servings: number } | null> {
    const recipe = await mine('recipes').where('id', recipeId).first();
    if (!recipe) return null;
    const items: any[] = await mine('recipe_items').where('recipe_id', recipeId);
    const total: Values = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    let grams = 0;
    for (const item of items) {
        const part = scale(values(item), Number(item.grams) / 100);
        for (const key of ['kcal', 'protein', 'carbs', 'fat'] as const) total[key] = (total[key] ?? 0) + (part[key] ?? 0);
        grams += Number(item.grams);
    }
    const servings = Math.max(0.5, Number(recipe.servings) || 1);
    return { total: scale(total, 1), perServing: scale(total, 1 / servings), grams, servings };
}

// ---------- Choices ----------

/** The food or recipe behind a reference ("ciqual:22010", "mine:4", "recipe:2"), or null if it is not the account's. */
export async function foodChoice(ref: string): Promise<FoodChoice | null> {
    const [kind, raw] = String(ref ?? '').split(':');
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) return null;
    if (kind === 'ciqual') {
        const row = await db('foods').where('code', id).first();
        return row ? { ref: `ciqual:${id}`, name: row.name, kind: 'ciqual', per100: values(row), perServing: null, portions: portionsFor(row.name) } : null;
    }
    if (kind === 'mine') {
        const row = await mine('my_foods').where('id', id).first();
        if (!row) return null;
        const portions = row.portion_grams ? [{ key: 'p0', label: row.portion_label || '1 portion', grams: Number(row.portion_grams) }] : [];
        return { ref: `mine:${id}`, name: row.name, kind: 'mine', per100: values(row), perServing: null, portions: [...portions, ...portionsFor(row.name).map((p) => ({ ...p, key: `q${p.key}` }))] };
    }
    if (kind === 'recipe') {
        const row = await mine('recipes').where('id', id).first();
        const totals = row ? await recipeTotals(id) : null;
        if (!row || !totals) return null;
        return {
            ref: `recipe:${id}`, name: row.name, kind: 'recipe',
            per100: totals.grams ? scale(totals.total, 100 / totals.grams) : null,
            perServing: totals.perServing, portions: [],
        };
    }
    return null;
}

/** Units offered for a choice: grams, its usual portions, or servings for a recipe. */
export function unitsFor(choice: FoodChoice): Record<string, string> {
    if (choice.kind === 'recipe') return { serving: 'portion(s)', ...(choice.per100 ? { g: 'g' } : {}) };
    return { g: 'g', ...Object.fromEntries(choice.portions.map((p) => [p.key, `× ${p.label} (${number(p.grams)} g)`])) };
}

/** What a quantity of a choice brings, and how to name it in the log. */
export function amountOf(choice: FoodChoice, quantity: number, unit: string): { values: Values; label: string; grams: number | null } {
    const q = Math.max(0, Number(quantity) || 0);
    if (choice.kind === 'recipe' && unit === 'serving') {
        return { values: scale(choice.perServing!, q), label: `${choice.name}${q === 1 ? '' : `, ${number(q)} portions`}`, grams: null };
    }
    const portion = choice.portions.find((p) => p.key === unit);
    const grams = portion ? portion.grams * q : q;
    const per100 = choice.per100 ?? { kcal: null, protein: null, carbs: null, fat: null };
    const what = portion ? `${number(q)} × ${portion.label}` : `${number(grams)} g`;
    return { values: scale(per100, grams / 100), label: `${choice.name}, ${what}`.slice(0, 120), grams };
}

/** Adds a food or a recipe to the log; returns the line's id. */
export async function addChoice(input: { ref: string; quantity: number; unit: string; meal?: string | null; date?: string }): Promise<{ id: number; label: string; values: Values }> {
    const choice = await foodChoice(input.ref);
    if (!choice) throw new Error('Aliment introuvable.');
    if (!(Number(input.quantity) > 0)) throw new Error('Indique une quantité.');
    const amount = amountOf(choice, Number(input.quantity), input.unit);
    const id = await addFood({ label: amount.label, meal: input.meal ?? null, ...amount.values, date: input.date });
    await mine('food_entries').where('id', id).update({ food_ref: choice.ref, quantity: Number(input.quantity), unit: input.unit });
    return { id, label: amount.label, values: amount.values };
}

// ---------- Search ----------

const kcalText = (v: Values, per: string) => (v.kcal === null ? 'calories inconnues' : `${Math.round(v.kcal)} kcal${per}`);

/** Recipes, own foods, then Ciqual foods whose name contains every word typed. Pairs [ref, label] for a select. */
export async function searchFoods(term: string, options: { recipes?: boolean; limit?: number } = {}): Promise<[string, string][]> {
    const words = searchable(term).split(' ').filter(Boolean).slice(0, 6);
    if (!words.length) return [];
    const limit = options.limit ?? 40;
    const filter = (query: any) => { for (const word of words) query.where('search', 'like', `%${word}%`); return query; };
    const first = `${words[0]}%`;
    const out: [string, string][] = [];
    if (options.recipes !== false) {
        const recipes: any[] = await filter(mine('recipes')).orderBy('name').limit(10).select('id', 'name');
        for (const row of recipes) {
            const totals = await recipeTotals(row.id);
            out.push([`recipe:${row.id}`, `Recette · ${row.name} · ${totals ? kcalText(totals.perServing, ' la portion') : ''}`]);
        }
    }
    const own: any[] = await filter(mine('my_foods')).orderBy('name').limit(10).select('id', 'name', 'kcal', 'protein', 'carbs', 'fat');
    for (const row of own) out.push([`mine:${row.id}`, `Mes aliments · ${row.name} · ${kcalText(values(row), ' / 100 g')}`]);
    const foods: any[] = await filter(db('foods'))
        .orderByRaw('case when search like ? then 0 else 1 end', [first]).orderByRaw('length(name)').orderBy('name')
        .limit(Math.max(5, limit - out.length)).select('code', 'name', 'kcal', 'protein', 'carbs', 'fat');
    for (const row of foods) out.push([`ciqual:${row.code}`, `${row.name} · ${kcalText(values(row), ' / 100 g')}`]);
    return out;
}

/** Search results for the AI: one line per food, with its reference and its values per 100 g. */
export async function searchForAi(query: string): Promise<string> {
    const found = await searchFoods(query, { limit: 12 });
    if (!found.length) return `Rien trouvé pour « ${query} ». Essaie un nom plus simple (« oeuf », « riz cuit »), ou estime cet aliment toi-même.`;
    const lines: string[] = [];
    for (const [ref] of found) {
        const choice = await foodChoice(ref);
        if (!choice) continue;
        const v = choice.per100;
        const values = v ? `${v.kcal ?? '?'} kcal, P ${v.protein ?? '?'} g, G ${v.carbs ?? '?'} g, L ${v.fat ?? '?'} g / 100 g` : 'valeurs inconnues';
        const extra = choice.kind === 'recipe' && choice.perServing ? ` ; recette de l'utilisateur, 1 portion = ${choice.perServing.kcal} kcal` : choice.kind === 'mine' ? ' ; aliment de l\'utilisateur' : '';
        lines.push(`${ref} | ${choice.name} | ${values}${extra}${choice.portions.length ? ` | portions : ${choice.portions.map((p) => `${p.label} = ${p.grams} g`).join(', ')}` : ''}`);
    }
    return lines.join('\n');
}

/** The label of a reference for a select (also its validation: null for what the account may not use). */
export async function choiceLabel(ref: string): Promise<string | null> {
    const choice = await foodChoice(ref);
    if (!choice) return null;
    return choice.kind === 'recipe' ? `Recette · ${choice.name}` : choice.kind === 'mine' ? `Mes aliments · ${choice.name}` : choice.name;
}

// ---------- Recent foods ----------

export type Recent = { id: number; label: string; meal: string | null; kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };

/** The last different lines of the log (same text, same values counted once), most recent first. */
export async function recentFoods(limit = 15): Promise<Recent[]> {
    const rows: any[] = await mine('food_entries').orderBy('id', 'desc').limit(300).select('id', 'label', 'meal', 'kcal', 'protein', 'carbs', 'fat');
    const seen = new Set<string>();
    const out: Recent[] = [];
    for (const row of rows) {
        const key = `${searchable(row.label)}|${row.kcal}|${row.protein}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(row);
        if (out.length >= limit) break;
    }
    return out;
}

/** Adds lines of the log again, for today (or `date`), in `meal` or in their own meal. */
export async function addAgain(ids: number[], meal: string | null, date: string = today()): Promise<number> {
    const rows: any[] = await mine('food_entries').whereIn('id', ids.slice(0, 50));
    for (const row of rows) {
        const id = await addFood({ label: row.label, meal: meal || row.meal, kcal: row.kcal, protein: row.protein, carbs: row.carbs, fat: row.fat, estimated: Boolean(row.estimated), date });
        await mine('food_entries').where('id', id).update({ food_ref: row.food_ref ?? null, quantity: row.quantity ?? null, unit: row.unit ?? null });
    }
    return rows.length;
}

/** Copies the lines of one day (all meals, or some) to another day. */
export async function copyDay(from: string, meals: string[], to: string = today()): Promise<number> {
    const query = mine('food_entries').where('date', from);
    if (meals.length) query.whereIn('meal', meals);
    const ids: number[] = (await query.orderBy('id').pluck('id')).map(Number);
    if (!ids.length) return 0;
    const rows: any[] = await mine('food_entries').whereIn('id', ids).orderBy('id');
    for (const row of rows) {
        const id = await addFood({ label: row.label, meal: row.meal, kcal: row.kcal, protein: row.protein, carbs: row.carbs, fat: row.fat, estimated: Boolean(row.estimated), date: to });
        await mine('food_entries').where('id', id).update({ food_ref: row.food_ref ?? null, quantity: row.quantity ?? null, unit: row.unit ?? null });
    }
    return rows.length;
}
