// The live workout: starting it, logging sets, progression suggestions. Used by the Séance page.
import { db, mine, own } from './database.ts';
import { e1rm, now, round } from './gym.ts';

export type PlanItem = { exercise_id: number; sets: number; rep_min: number | null; rep_max: number | null; rest_seconds: number | null; superset: string | null };

type ExerciseRow = { id: number; name: string; muscle: string; kind: string; equipment: string; level: string; image_key: string | null; howto: string | null; rest_seconds: number; rep_min: number; rep_max: number; increment_kg: number; notes: string | null };
type SetRow = { id: number; client_id: string | null; exercise_id: number; exercise_order: number; set_number: number; weight: number | null; reps: number | null; rpe: number | null; heart_rate?: number | null; is_warmup: number | boolean };

const fr = (n: number) => String(n).replace('.', ',');

const num = (value: unknown, min: number, max: number): number | null => {
    const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
    return value === null || value === '' || value === undefined || !Number.isFinite(n) ? null : Math.min(max, Math.max(min, n));
};

export async function activeWorkout() {
    return mine('workouts').whereNull('ended_at').orderBy('started_at', 'desc').first();
}

/** The routine that comes after the last one done, in rotation order. */
async function nextRoutineId(): Promise<number | null> {
    const routines = await mine('routines').whereNull('archived_at').orderBy(['sort', 'id']).select('id');
    if (!routines.length) return null;
    const last = await mine('workouts').whereNotNull('routine_id').whereNull('archived_at').orderBy('started_at', 'desc').first('routine_id');
    const index = routines.findIndex((routine: { id: number }) => routine.id === last?.routine_id);
    return routines[(index + 1) % routines.length].id;
}

export async function startWorkout(routineId: number | null): Promise<number> {
    const existing = await activeWorkout();
    if (existing) return existing.id;
    let plan: PlanItem[] = [];
    let name = 'Séance libre';
    if (routineId) {
        const routine = await mine('routines').where('id', routineId).whereNull('archived_at').first();
        if (!routine) throw new Error('Séance type introuvable');
        name = routine.name;
        plan = (await mine('routine_exercises').where('routine_id', routineId).orderBy('sort'))
            .map((item: any) => ({ exercise_id: item.exercise_id, sets: item.sets, rep_min: item.rep_min, rep_max: item.rep_max, rest_seconds: item.rest_seconds, superset: item.superset || null }));
    }
    const stamp = now();
    const [id] = await mine('workouts').insert({ routine_id: routineId, name, started_at: stamp, plan: JSON.stringify(plan), created_at: stamp, updated_at: stamp });
    return Number(typeof id === 'object' ? (id as any).id : id);
}

async function readPlan(workoutId: number): Promise<PlanItem[]> {
    const row = await mine('workouts').where('id', workoutId).first('plan');
    try { return JSON.parse(row?.plan ?? '[]'); } catch { return []; }
}

export async function addExercise(workoutId: number, exerciseId: number): Promise<void> {
    const exercise = await mine('exercises').where('id', exerciseId).first();
    if (!exercise) throw new Error('Exercice introuvable');
    const plan = await readPlan(workoutId);
    plan.push({ exercise_id: exerciseId, sets: 3, rep_min: null, rep_max: null, rest_seconds: null, superset: null });
    await mine('workouts').where('id', workoutId).update({ plan: JSON.stringify(plan), updated_at: now() });
}

/** Swaps the exercise at `order` (machine taken…), keeping the sets already logged on the old one. */
export async function replaceExercise(workoutId: number, order: number, exerciseId: number): Promise<void> {
    const exercise = await mine('exercises').where('id', exerciseId).first();
    const plan = await readPlan(workoutId);
    if (!exercise || !plan[order]) throw new Error('Remplacement impossible');
    const logged = await mine('workout_sets').where({ workout_id: workoutId, exercise_order: order }).first('id');
    if (logged) plan.splice(order + 1, 0, { ...plan[order], exercise_id: exerciseId });
    else plan[order] = { ...plan[order], exercise_id: exerciseId };
    // Later sets keep pointing at their own exercise order.
    if (logged) await mine('workout_sets').where('workout_id', workoutId).where('exercise_order', '>', order).increment('exercise_order', 1);
    await mine('workouts').where('id', workoutId).update({ plan: JSON.stringify(plan), updated_at: now() });
}

/** Removes an exercise not started yet from the workout in progress. */
export async function removeExercise(workoutId: number, order: number): Promise<void> {
    const plan = await readPlan(workoutId);
    if (!plan[order]) throw new Error('Exercice inconnu');
    const logged = await mine('workout_sets').where({ workout_id: workoutId, exercise_order: order }).first('id');
    if (logged) throw new Error('Des séries sont déjà faites sur cet exercice');
    plan.splice(order, 1);
    await mine('workout_sets').where('workout_id', workoutId).where('exercise_order', '>', order).decrement('exercise_order', 1);
    await mine('workouts').where('id', workoutId).update({ plan: JSON.stringify(plan), updated_at: now() });
}

export type SetInput = { client_id: string; order: number; set_number: number; weight: unknown; reps: unknown; rpe?: unknown; is_warmup?: unknown; heart_rate?: unknown };

/** Saves a set; idempotent on `client_id`, so the browser may safely resend it after a network failure. */
export async function logSet(workoutId: number, input: SetInput): Promise<number> {
    const clientId = String(input.client_id ?? '').slice(0, 64);
    if (!clientId) throw new Error('client_id manquant');
    const plan = await readPlan(workoutId);
    const order = Number(input.order);
    const item = plan[order];
    if (!item) throw new Error('Exercice inconnu dans la séance');
    const weight = num(input.weight, -500, 1000);
    const reps = num(input.reps, 0, 1000);
    const rpe = num(input.rpe, 1, 10);
    const warmup = Boolean(input.is_warmup);
    // Cardio: `weight` is the distance (km) and `reps` the minutes, so no estimated 1RM.
    const cardio = (await mine('exercises').where('id', item.exercise_id).first('kind'))?.kind === 'cardio';
    const heartRate = num(input.heart_rate, 30, 240);
    const values = {
        workout_id: workoutId,
        exercise_id: item.exercise_id,
        exercise_order: order,
        set_number: Math.max(1, Math.round(Number(input.set_number) || 1)),
        weight, reps: reps === null ? null : Math.round(reps), rpe, is_warmup: warmup,
        heart_rate: heartRate === null ? null : Math.round(heartRate),
        e1rm: cardio || warmup || weight === null || reps === null ? null : e1rm(weight, reps) || null,
        updated_at: now(),
    };
    const existing = await mine('workout_sets').where('client_id', clientId).first('id', 'workout_id');
    if (existing) {
        if (existing.workout_id !== workoutId) throw new Error('Série d\'une autre séance');
        await mine('workout_sets').where('id', existing.id).update(values);
        return existing.id;
    }
    const [id] = await mine('workout_sets').insert({ ...values, client_id: clientId, done_at: now(), created_at: now() });
    return Number(typeof id === 'object' ? (id as any).id : id);
}

export async function deleteSet(workoutId: number, clientId: string): Promise<void> {
    await mine('workout_sets').where({ workout_id: workoutId, client_id: String(clientId) }).delete();
}

export async function finishWorkout(workoutId: number, notes: string | null): Promise<void> {
    const count = await mine('workout_sets').where('workout_id', workoutId).count({ n: '*' }).first();
    if (!Number(count?.n)) {
        await mine('workouts').where('id', workoutId).delete();
        return;
    }
    await mine('workouts').where('id', workoutId).update({ ended_at: now(), notes: notes ? String(notes).slice(0, 2000) : null, updated_at: now() });
}

export async function cancelWorkout(workoutId: number): Promise<void> {
    await mine('workouts').where('id', workoutId).delete();
}

/**
 * Double progression on the last workout of the exercise: every working set at the top of the range means more
 * weight next time; otherwise same weight, one more rep.
 */
export function suggest(exercise: ExerciseRow, repMin: number, repMax: number, previous: SetRow[]) {
    const work = previous.filter((set) => !set.is_warmup && set.reps !== null);
    if (!work.length) return null;
    if (exercise.kind === 'cardio') {
        const last = work.at(-1)!;
        const km = Number(last.weight ?? 0), minutes = Number(last.reps);
        return { weight: last.weight, reps: minutes, text: `Dernière fois : ${km ? `${fr(km)} km en ` : ''}${minutes} min. Fais un peu plus long, ou la même durée un peu plus vite.` };
    }
    if (exercise.kind === 'time') {
        const best = Math.max(...work.map((set) => Number(set.reps)));
        return { weight: null, reps: best + 5, text: `Vise ${best + 5} s (dernière fois ${best} s).` };
    }
    const top = Math.max(...work.map((set) => Number(set.weight ?? 0)));
    const atTop = work.filter((set) => Number(set.weight ?? 0) === top);
    const allAtMax = atTop.every((set) => Number(set.reps) >= repMax);
    const highRpe = atTop.some((set) => Number(set.rpe ?? 0) >= 9.5);
    if (allAtMax && !highRpe && exercise.increment_kg > 0) {
        const weight = round(top + exercise.increment_kg, 0.25);
        return { weight, reps: repMin, text: `Toutes tes séries à ${fr(top)} kg ont atteint ${repMax} reps : passe à ${fr(weight)} kg × ${repMin}.` };
    }
    const minReps = Math.min(...atTop.map((set) => Number(set.reps)));
    const reps = Math.min(repMax, minReps + 1);
    return { weight: top, reps, text: `Reste à ${fr(top)} kg et vise ${reps} reps sur chaque série (fourchette ${repMin}–${repMax}).` };
}

/** Everything the Séance page shows. */
export async function sessionState() {
    const workout = await activeWorkout();
    const exercises: ExerciseRow[] = await mine('exercises').orderBy('name');
    const byId = new Map(exercises.map((exercise) => [exercise.id, exercise]));
    const catalog = exercises.filter((exercise: any) => !exercise.is_archived).map((exercise) => ({ id: exercise.id, name: exercise.name, muscle: exercise.muscle }));

    if (!workout) {
        const routines = await mine('routines').whereNull('archived_at').orderBy(['sort', 'id']).select('id', 'name',
            mine('routine_exercises').count('*').whereRaw('routine_exercises.routine_id = routines.id').as('exercise_count'),
            mine('workouts').max('started_at').whereRaw('workouts.routine_id = routines.id').whereNull('archived_at').as('last_done_at'));
        return { active: null, routines, nextRoutineId: await nextRoutineId(), catalog };
    }

    const plan = await readPlan(workout.id);
    const sets: SetRow[] = await mine('workout_sets').where('workout_id', workout.id).orderBy(['exercise_order', 'set_number']);
    const items = [];
    for (const [order, item] of plan.entries()) {
        const exercise = byId.get(item.exercise_id);
        if (!exercise) continue;
        const repMin = item.rep_min ?? exercise.rep_min;
        const repMax = item.rep_max ?? exercise.rep_max;
        // Sets of the last earlier workout with this exercise.
        const last = await mine('workout_sets').join('workouts', 'workouts.id', 'workout_sets.workout_id')
            .where('workout_sets.exercise_id', exercise.id).whereNot('workout_sets.workout_id', workout.id).whereNull('workouts.archived_at')
            .orderBy('workouts.started_at', 'desc').first('workout_sets.workout_id', 'workouts.started_at');
        const previous: SetRow[] = last ? await mine('workout_sets').where({ workout_id: last.workout_id, exercise_id: exercise.id }).orderBy('set_number') : [];
        const best = await mine('workout_sets').where('exercise_id', exercise.id).where('is_warmup', false).where('workout_sets.is_archived', false).max({ e1rm: 'e1rm' }).first();
        items.push({
            order,
            exercise_id: exercise.id,
            name: exercise.name,
            muscle: exercise.muscle,
            kind: exercise.kind,
            notes: exercise.notes,
            howto: exercise.howto,
            image_key: exercise.image_key,
            equipment: exercise.equipment,
            level: exercise.level,
            rest: item.rest_seconds ?? exercise.rest_seconds,
            rep_min: repMin,
            rep_max: repMax,
            target_sets: item.sets,
            superset: item.superset,
            best_e1rm: best?.e1rm ?? null,
            last_date: last?.started_at ?? null,
            previous: previous.filter((set) => !set.is_warmup).map((set) => ({ weight: set.weight, reps: set.reps, rpe: set.rpe, heart_rate: set.heart_rate ?? null })),
            suggestion: suggest(exercise, repMin, repMax, previous),
            sets: sets.filter((set) => set.exercise_order === order)
                .map((set) => ({ client_id: set.client_id, set_number: set.set_number, weight: set.weight, reps: set.reps, rpe: set.rpe, heart_rate: set.heart_rate ?? null, is_warmup: Boolean(set.is_warmup) })),
        });
    }
    return {
        active: { id: workout.id, name: workout.name, started_at: workout.started_at, exercises: items },
        routines: [],
        nextRoutineId: null,
        catalog,
    };
}
