// Option lists of the selects that point to the user's own records (Navette's JavaScript select, searched in the browser).
import { mine } from './database.ts';
import { Muscle } from './enums.ts';

/** The user's active exercises, "Name · Muscle"; with `sameMuscleAs`, that muscle first and marked "même muscle". */
export async function exerciseOptions(options: { exclude?: number; sameMuscleAs?: string; includeArchived?: boolean } = {}): Promise<[string, string][]> {
    const query = mine('exercises').select('id', 'name', 'muscle').orderBy('name');
    if (!options.includeArchived) query.where('is_archived', false);
    if (options.exclude) query.whereNot('id', options.exclude);
    const rows: { id: number; name: string; muscle: string }[] = await query;
    const muscle = options.sameMuscleAs;
    if (muscle) rows.sort((a, b) => Number(b.muscle === muscle) - Number(a.muscle === muscle));
    return rows.map((r) => [String(r.id), `${r.name} · ${Muscle.getLabel(r.muscle) ?? r.muscle}${muscle && r.muscle === muscle ? ' · même muscle' : ''}`]);
}

/** The user's routines, in rotation order. */
export async function routineOptions(): Promise<[string, string][]> {
    const rows: { id: number; name: string }[] = await mine('routines').orderBy(['sort', 'id']).select('id', 'name');
    return rows.map((r) => [String(r.id), r.name]);
}
