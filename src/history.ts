// History export (CSV, opens in Excel/Numbers/Sheets) and import from Fonte, Strong or Hevy exports.
import { mine } from './database.ts';
import { ImportSource } from './enums.ts';
import { e1rm, now } from './gym.ts';

// ---------- CSV ----------

/** Parses a CSV text (separator `,` or `;`, quoted fields, BOM). */
export function parseCsv(text: string): string[][] {
    const src = text.replace(/^﻿/, '');
    const firstLine = src.slice(0, src.indexOf('\n') >>> 0 || src.length);
    const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
            if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
            else if (c === '"') quoted = false;
            else field += c;
        } else if (c === '"') quoted = true;
        else if (c === sep) { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && src[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some((v) => v.trim() !== '')) rows.push(row);
            row = [];
        } else field += c;
    }
    row.push(field);
    if (row.some((v) => v.trim() !== '')) rows.push(row);
    return rows;
}

const cell = (value: unknown) => {
    const s = value === null || value === undefined ? '' : String(value);
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const EXPORT_HEADER = ['Date', 'Séance', 'Durée (min)', 'Exercice', 'Série', 'Poids (kg)', 'Reps', 'Effort (RPE)', 'Échauffement', 'Notes'];

/** All the finished workouts of the user, one line per set. UTF-8 with BOM, for Excel. */
export async function exportHistoryCsv(): Promise<string> {
    const rows: any[] = await mine('workout_sets').join('workouts', 'workouts.id', 'workout_sets.workout_id').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .whereNotNull('workouts.ended_at').orderBy([{ column: 'workouts.started_at' }, { column: 'workout_sets.exercise_order' }, { column: 'workout_sets.set_number' }])
        .select('workouts.started_at', 'workouts.ended_at', 'workouts.name as workout', 'workouts.notes', 'exercises.name as exercise',
            'workout_sets.set_number', 'workout_sets.weight', 'workout_sets.reps', 'workout_sets.rpe', 'workout_sets.is_warmup');
    const lines = [EXPORT_HEADER.join(',')];
    for (const r of rows) {
        const minutes = r.ended_at ? Math.round((Date.parse(r.ended_at.replace(' ', 'T') + 'Z') - Date.parse(r.started_at.replace(' ', 'T') + 'Z')) / 60000) : '';
        lines.push([new Date(r.started_at.replace(' ', 'T') + 'Z').toISOString(), r.workout ?? '', minutes, r.exercise, r.set_number, r.weight ?? '', r.reps ?? '', r.rpe ?? '', r.is_warmup ? 'oui' : '', r.notes ?? ''].map(cell).join(','));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
}

// ---------- Import ----------

export type ImportFormat = 'auto' | 'muscu' | 'strong' | 'hevy';
type ImportedSet = { date: Date; end: Date | null; workout: string; exercise: string; setNumber: number; weight: number | null; reps: number | null; rpe: number | null; warmup: boolean; notes: string | null };

const n = (v: string | undefined) => { if (v === undefined || v.trim() === '') return null; const x = Number(v.replace(',', '.')); return Number.isFinite(x) ? x : null; };

/** Strong exports "2h 5m", "45m" or seconds; returns minutes. */
const durationMinutes = (v: string | undefined) => {
    if (!v) return null;
    const h = Number(v.match(/(\d+)\s*h/)?.[1] ?? 0), m = Number(v.match(/(\d+)\s*m(?!s)/)?.[1] ?? 0);
    if (h || m) return h * 60 + m;
    const s = Number(v);
    return Number.isFinite(s) && s > 0 ? Math.round(s / 60) : null;
};

/** "28 Nov 2026, 18:00" (Hevy), "2026-11-28 18:00:00" (Strong), ISO (Fonte). */
function parseDate(v: string | undefined): Date | null {
    if (!v) return null;
    const d = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(v) ? v.replace(' ', 'T') : v.replace(/,/, ''));
    return Number.isFinite(d.getTime()) ? d : null;
}

function detect(header: string[]): Exclude<ImportFormat, 'auto'> | null {
    const h = header.map((x) => x.trim().toLowerCase());
    if (h.includes('exercise_title') && h.includes('start_time')) return 'hevy';
    if (h.includes('exercise name') && h.includes('set order')) return 'strong';
    if (h.includes('exercice') && h.includes('série')) return 'muscu';
    return null;
}

function readSets(rows: string[][], format: Exclude<ImportFormat, 'auto'>, pounds: boolean): ImportedSet[] {
    const [header, ...data] = rows;
    const col = (name: string) => header.findIndex((x) => x.trim().toLowerCase() === name.toLowerCase());
    const get = (row: string[], name: string) => { const i = col(name); return i >= 0 ? row[i] : undefined; };
    const kg = (v: number | null) => (v === null ? null : pounds ? Math.round(v * 0.45359237 * 4) / 4 : v);
    const out: ImportedSet[] = [];
    for (const row of data) {
        if (format === 'hevy') {
            const date = parseDate(get(row, 'start_time'));
            if (!date || !get(row, 'exercise_title')) continue;
            out.push({ date, end: parseDate(get(row, 'end_time')), workout: get(row, 'title') ?? 'Séance', exercise: get(row, 'exercise_title')!.trim(),
                setNumber: (n(get(row, 'set_index')) ?? 0) + 1, weight: kg(n(get(row, 'weight_kg') ?? get(row, 'weight_lbs'))), reps: n(get(row, 'reps')) ?? n(get(row, 'duration_seconds')),
                rpe: n(get(row, 'rpe')), warmup: (get(row, 'set_type') ?? '').toLowerCase() === 'warmup', notes: get(row, 'description') || null });
        } else if (format === 'strong') {
            const date = parseDate(get(row, 'Date'));
            if (!date || !get(row, 'Exercise Name')) continue;
            const order = get(row, 'Set Order') ?? '';
            const minutes = durationMinutes(get(row, 'Duration') ?? get(row, 'Workout Duration'));
            out.push({ date, end: minutes ? new Date(date.getTime() + minutes * 60000) : null, workout: get(row, 'Workout Name') ?? 'Séance', exercise: get(row, 'Exercise Name')!.trim(),
                setNumber: n(order) ?? 1, weight: kg(n(get(row, 'Weight'))), reps: n(get(row, 'Reps')) ?? n(get(row, 'Seconds')),
                rpe: n(get(row, 'RPE')), warmup: /^w/i.test(order), notes: get(row, 'Workout Notes') || null });
        } else {
            const date = parseDate(get(row, 'Date'));
            if (!date || !get(row, 'Exercice')) continue;
            const minutes = n(get(row, 'Durée (min)'));
            out.push({ date, end: minutes ? new Date(date.getTime() + minutes * 60000) : null, workout: get(row, 'Séance') || 'Séance', exercise: get(row, 'Exercice')!.trim(),
                setNumber: n(get(row, 'Série')) ?? 1, weight: kg(n(get(row, 'Poids (kg)'))), reps: n(get(row, 'Reps')),
                rpe: n(get(row, 'Effort (RPE)')), warmup: (get(row, 'Échauffement') ?? '').trim() !== '', notes: get(row, 'Notes') || null });
        }
    }
    return out;
}

/** Muscle of an exercise unknown to the app, guessed from its (French or English) name. */
function guessMuscle(name: string): string {
    const s = name.toLowerCase();
    const rules: [RegExp, string][] = [
        [/bench|développé couché|chest|pec|écarté|fly|push.?up|pompe|dip/, 'pectoraux'], [/squat|leg press|presse|extension|fente|lunge/, 'quadriceps'],
        [/deadlift|soulevé|rdl|romanian|leg curl|hamstring|ischio/, 'ischios'], [/hip thrust|glute|fessier|bridge/, 'fessiers'],
        [/row|rowing|pull|traction|tirage|lat|chin/, 'dos'], [/overhead|shoulder|épaule|lateral|latérale|military|militaire|face pull|oiseau/, 'epaules'],
        [/curl|biceps/, 'biceps'], [/tricep|skull|barre au front|pushdown/, 'triceps'], [/calf|mollet/, 'mollets'],
        [/crunch|plank|gainage|abs|abdo/, 'abdos'], [/run|bike|vélo|row(ing)? machine|elliptical|cardio|course/, 'cardio'],
    ];
    return rules.find(([re]) => re.test(s))?.[1] ?? 'autre';
}

/** Imports a CSV export; skips workouts already present (same start time). Returns what was imported. */
export async function importHistoryCsv(text: string, format: ImportFormat = 'auto', pounds = false): Promise<{ workouts: number; sets: number; exercises: string[]; skipped: number; format: string }> {
    const rows = parseCsv(text);
    if (rows.length < 2) throw new Error('Fichier vide ou illisible.');
    const kind = format === 'auto' ? detect(rows[0]) : format;
    if (!kind) throw new Error('Format non reconnu : exporte depuis Fonte, Strong ou Hevy (fichier CSV).');
    const sets = readSets(rows, kind, pounds);
    if (!sets.length) throw new Error('Aucune série trouvée dans ce fichier.');

    // Workouts: same start time and same name.
    const groups = new Map<string, ImportedSet[]>();
    for (const s of sets) {
        const key = `${s.date.toISOString()}|${s.workout}`;
        groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    const exercises = new Map<string, number>(((await mine('exercises').select('id', 'name')) as any[]).map((e) => [e.name.toLowerCase(), e.id]));
    const created: string[] = [];
    let workouts = 0, imported = 0, skipped = 0;
    const db = (value: Date) => value.toISOString().slice(0, 19).replace('T', ' ');
    for (const group of groups.values()) {
        const first = group[0];
        if (await mine('workouts').where('started_at', db(first.date)).first('id')) { skipped++; continue; }
        const order: string[] = [];
        for (const s of group) if (!order.includes(s.exercise)) order.push(s.exercise);
        for (const name of order) {
            if (exercises.has(name.toLowerCase())) continue;
            const muscle = guessMuscle(name);
            const [id] = await mine('exercises').insert({ name: name.slice(0, 120), muscle, equipment: 'autre', kind: 'weight', level: 'debutant', rest_seconds: 120, rep_min: 8, rep_max: 12, increment_kg: 2.5, created_at: now(), updated_at: now() });
            exercises.set(name.toLowerCase(), Number(id));
            created.push(name);
        }
        const end = first.end ?? new Date(first.date.getTime() + 60 * 60000);
        const plan = order.map((name) => ({ exercise_id: exercises.get(name.toLowerCase()), sets: group.filter((s) => s.exercise === name && !s.warmup).length || 1, rep_min: null, rep_max: null, rest_seconds: null, superset: null }));
        const [workoutId] = await mine('workouts').insert({ name: first.workout.slice(0, 120), routine_id: null, started_at: db(first.date), ended_at: db(end), notes: first.notes, plan: JSON.stringify(plan), created_at: now(), updated_at: now() });
        workouts++;
        for (const s of group) {
            const exerciseOrder = order.indexOf(s.exercise);
            await mine('workout_sets').insert({
                workout_id: Number(workoutId), exercise_id: exercises.get(s.exercise.toLowerCase()), exercise_order: exerciseOrder, set_number: s.setNumber,
                weight: s.weight, reps: s.reps === null ? null : Math.round(s.reps), rpe: s.rpe, is_warmup: s.warmup,
                e1rm: s.warmup || s.weight === null || s.reps === null ? null : e1rm(s.weight, s.reps) || null,
                client_id: `import-${workoutId}-${exerciseOrder}-${s.setNumber}-${imported}`, done_at: db(s.date), created_at: now(), updated_at: now(),
            });
            imported++;
        }
    }
    return { workouts, sets: imported, exercises: created, skipped, format: kind };
}

export type ImportResult = Awaited<ReturnType<typeof importHistoryCsv>>;

/** What the "Mes données" page (and the iPhone app) tells after an import. */
export function importSummary(r: ImportResult): { title: string; body: string } {
    const created = r.exercises.length ? ` ${r.exercises.length} exercice(s) créé(s) : ${r.exercises.slice(0, 6).join(', ')}${r.exercises.length > 6 ? '…' : ''}.` : '';
    const skipped = r.skipped ? ` ${r.skipped} séance(s) déjà présente(s) ignorée(s).` : '';
    return { title: `${r.workouts} séance(s) importée(s)`, body: `${r.sets} séries (format ${ImportSource.getLabel(r.format)}).${created}${skipped}` };
}
