// Workouts done without the app (forgotten, on paper), added to the history by the coach once the user confirms.
import { db, mine } from './database.ts';
import { e1rm, MUSCLES, now, TIMEZONE } from './gym.ts';

export type PastSet = { weight: number | null; reps: number | null; rpe: number | null; warmup: boolean };
export type PastExercise = { exercise: string; muscle: string; kind: 'weight' | 'bodyweight' | 'assisted' | 'time' | 'cardio'; sets: PastSet[] };
export type PastWorkout = { name: string; date: string; start: string; minutes: number; notes: string; exercises: PastExercise[] };

/** "2026-11-26" + "18:00" in the app's time zone, as stored (UTC, "YYYY-MM-DD HH:MM:SS"). */
export function localToUtc(date: string, time: string): string {
    const guess = new Date(`${date}T${time}:00Z`);
    // Offset of the time zone at that moment: the same instant written in the zone, read back as UTC.
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(guess).map((part) => [part.type, part.value]));
    const asZone = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    return new Date(guess.getTime() - (asZone - guess.getTime())).toISOString().slice(0, 19).replace('T', ' ');
}

const KINDS: PastExercise['kind'][] = ['weight', 'bodyweight', 'assisted', 'time', 'cardio'];
const numberOrNull = (value: unknown) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The coach's input made safe: its tool is not "strict" (the API refuses a grammar this large next to the other tools),
 * so every value is checked and converted here, and anything malformed becomes a message for the model.
 */
export function normalizePastWorkout(input: unknown): PastWorkout | string {
    if (!input || typeof input !== 'object') return 'Entrée invalide.';
    const raw = input as Record<string, unknown>;
    if (!Array.isArray(raw.exercises)) return 'exercises doit être une liste.';
    const exercises: PastExercise[] = [];
    for (const item of raw.exercises.slice(0, 30)) {
        if (!item || typeof item !== 'object') return 'Chaque exercice doit être un objet.';
        const e = item as Record<string, unknown>;
        const name = text(e.exercise, 120);
        if (!name) return 'Un exercice n\'a pas de nom.';
        const kind = KINDS.includes(e.kind as PastExercise['kind']) ? (e.kind as PastExercise['kind']) : 'weight';
        if (!Array.isArray(e.sets)) return `sets de ${name} doit être une liste.`;
        const sets: PastSet[] = e.sets.slice(0, 30).map((set) => {
            const s = (set && typeof set === 'object' ? set : {}) as Record<string, unknown>;
            const reps = numberOrNull(s.reps);
            return { weight: numberOrNull(s.weight), reps: reps === null ? null : Math.max(0, Math.round(reps)), rpe: numberOrNull(s.rpe), warmup: s.warmup === true };
        });
        exercises.push({ exercise: name, muscle: text(e.muscle, 40), kind, sets });
    }
    return {
        name: text(raw.name, 120) || 'Séance',
        date: text(raw.date, 10),
        start: text(raw.start, 5) || '18:00',
        minutes: Math.round(Number(raw.minutes)) || 60,
        notes: text(raw.notes, 1000),
        exercises,
    };
}

/** Why this workout cannot be added, or null. */
export function pastWorkoutProblem(workout: PastWorkout): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workout.date) || Number.isNaN(Date.parse(workout.date))) return 'date doit être au format AAAA-MM-JJ.';
    if (!/^\d{2}:\d{2}$/.test(workout.start)) return 'start doit être au format HH:MM.';
    if (localToUtc(workout.date, workout.start) > now()) return 'Cette date est dans le futur : seules les séances déjà faites vont dans l\'historique.';
    if (!workout.exercises.length || !workout.exercises.some((item) => item.sets.length)) return 'Aucune série : il faut au moins un exercice avec ses séries.';
    if (workout.minutes < 5 || workout.minutes > 360) return 'minutes doit être entre 5 et 360.';
    for (const item of workout.exercises) if (!(item.muscle in MUSCLES)) return `Muscle inconnu pour ${item.exercise} : ${item.muscle}.`;
    return null;
}

const number = (value: number | null) => (value === null ? '?' : String(value).replace('.', ','));
const setText = (kind: PastExercise['kind'], set: PastSet) =>
    `${set.warmup ? 'échauff. ' : ''}${kind === 'cardio' ? `${number(set.weight)} km en ${number(set.reps)} min` : kind === 'time' ? `${number(set.reps)} s` : `${number(set.weight)} kg × ${number(set.reps)}`}`;

/** One line for the confirmation card: when, what, and every set. */
export function describePastWorkout(workout: PastWorkout): string {
    const day = new Date(`${workout.date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    const exercises = workout.exercises.filter((item) => item.sets.length)
        .map((item) => `${item.exercise} ${item.sets.map((set) => setText(item.kind, set)).join(', ')}`);
    return `Ajouter à l'historique : ${workout.name}, ${day} à ${workout.start.replace(':', 'h')}, ${workout.minutes} min. ${exercises.join(' · ')}.`;
}

/** Adds the workout and its sets; exercises unknown to the app are created. Skipped when a workout starts at the same time. */
export async function logPastWorkout(workout: PastWorkout): Promise<string> {
    const problem = pastWorkoutProblem(workout);
    if (problem) throw new Error(problem);
    const started = localToUtc(workout.date, workout.start);
    const ended = new Date(Date.parse(started.replace(' ', 'T') + 'Z') + workout.minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
    if (await mine('workouts').where('started_at', started).first('id')) return `Déjà dans l'historique : une séance commence à cette heure le ${workout.date}.`;
    const exercises = workout.exercises.filter((item) => item.sets.length);
    const created: string[] = [];
    let count = 0;
    await db.transaction(async (trx) => {
        const ids: number[] = [];
        for (const item of exercises) {
            const name = item.exercise.trim().slice(0, 120);
            let found = await mine('exercises', trx).whereRaw('lower(name) = lower(?)', [name]).first('id');
            if (!found) {
                const [id] = await mine('exercises', trx).insert({
                    name, muscle: item.muscle, equipment: 'autre', kind: item.kind, level: 'debutant', rest_seconds: item.kind === 'cardio' ? 0 : 120,
                    rep_min: 8, rep_max: 12, increment_kg: item.kind === 'weight' ? 2.5 : 0, created_at: now(), updated_at: now(),
                });
                found = { id };
                created.push(name);
            }
            ids.push(Number(found.id));
        }
        const plan = exercises.map((item, index) => ({ exercise_id: ids[index], sets: item.sets.filter((set) => !set.warmup).length || 1, rep_min: null, rep_max: null, rest_seconds: null, superset: null }));
        const [workoutId] = await mine('workouts', trx).insert({ name: workout.name.trim().slice(0, 120) || 'Séance', routine_id: null, started_at: started, ended_at: ended, notes: workout.notes.trim() || null, plan: JSON.stringify(plan), created_at: now(), updated_at: now() });
        for (const [order, item] of exercises.entries()) {
            for (const [index, set] of item.sets.entries()) {
                const lifted = item.kind === 'weight' && !set.warmup && set.weight !== null && set.reps !== null && set.reps > 0;
                await mine('workout_sets', trx).insert({
                    workout_id: Number(workoutId), exercise_id: ids[order], exercise_order: order, set_number: index + 1,
                    weight: set.weight, reps: set.reps === null ? null : Math.round(set.reps), rpe: set.rpe, is_warmup: set.warmup,
                    e1rm: lifted ? e1rm(set.weight!, set.reps!) || null : null,
                    client_id: `coach-${workoutId}-${order}-${index + 1}`, done_at: started, created_at: now(), updated_at: now(),
                });
                count++;
            }
        }
    });
    return `Séance ajoutée à l'historique : ${workout.name}, ${count} série(s).${created.length ? ` Exercices créés : ${created.join(', ')}.` : ''}`;
}
