// Aggregates for the dashboard.
import { db, mine, own } from './database.ts';

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 19).replace('T', ' ');

/** Totals of a 7-day window: the last 7 days, or the 7 days ending `offset` days ago. */
export async function weekSummary(offset = 0) {
    const since = daysAgo(7 + offset);
    const until = daysAgo(offset);
    const workouts = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').where('started_at', '>=', since).where('started_at', '<=', until).count({ n: '*' }).first();
    // Cardio sets count as sets, but their distance × minutes is not a lifted volume.
    const sets = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('is_warmup', false).where('workout_sets.is_archived', false).where('done_at', '>=', since).where('done_at', '<=', until)
        .select(db.raw('count(*) as n'), db.raw("coalesce(sum(case when exercises.kind = 'cardio' then 0 else coalesce(weight,0) * coalesce(reps,0) end), 0) as volume")).first();
    return { workouts: Number(workouts?.n ?? 0), sets: Number((sets as any)?.n ?? 0), volume: Math.round(Number((sets as any)?.volume ?? 0)), records: (await recentRecords(30)).length };
}

/** Sets that beat the best estimated 1RM of their exercise at the time. */
export async function recentRecords(days: number) {
    const rows = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm').orderBy('done_at')
        .select('workout_sets.id', 'workout_sets.exercise_id', 'exercises.name', 'workout_sets.e1rm', 'workout_sets.weight', 'workout_sets.reps', 'workout_sets.done_at');
    const best = new Map<number, number>();
    const since = daysAgo(days);
    const records: typeof rows = [];
    for (const row of rows) {
        const previous = best.get(row.exercise_id);
        if (previous !== undefined && row.e1rm > previous && row.done_at >= since) records.push(row);
        if (previous === undefined || row.e1rm > previous) best.set(row.exercise_id, row.e1rm);
    }
    return records.reverse();
}

/** Best e1RM of each workout for one exercise, oldest first. */
export async function e1rmHistory(exerciseId: number) {
    return mine('workout_sets').join('workouts', 'workouts.id', 'workout_sets.workout_id')
        .where('workout_sets.exercise_id', exerciseId).where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm')
        .groupBy('workouts.id', 'workouts.started_at').orderBy('workouts.started_at')
        .select('workouts.started_at', db.raw('max(workout_sets.e1rm) as e1rm'), db.raw('max(workout_sets.weight) as weight'));
}

/** Working sets per muscle over the last `days` days. */
export async function setsPerMuscle(days: number) {
    return mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('is_warmup', false).where('workout_sets.is_archived', false).where('done_at', '>=', daysAgo(days))
        .groupBy('exercises.muscle').select('exercises.muscle', db.raw('count(*) as n'));
}

/**
 * Exercises whose best e1RM of the last 3 workouts does not beat the best before them (at least 5 workouts):
 * time to change the rep range, the variant, or to deload.
 */
export async function stalledExercises() {
    const exercises = await mine('workout_sets').where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm').distinct('exercise_id').pluck('exercise_id');
    const out: { id: number; name: string; best: number; recent: number; sessions: number }[] = [];
    for (const id of exercises) {
        const history = await e1rmHistory(id);
        if (history.length < 5) continue;
        const recent = history.slice(-3).map((row: any) => Number(row.e1rm));
        const before = history.slice(0, -3).map((row: any) => Number(row.e1rm));
        const bestBefore = Math.max(...before);
        const bestRecent = Math.max(...recent);
        if (bestRecent <= bestBefore) {
            const exercise = await mine('exercises').where('id', id).first('name');
            out.push({ id, name: exercise?.name ?? '?', best: bestBefore, recent: bestRecent, sessions: history.length });
        }
    }
    return out;
}

/** Consecutive weeks (Monday to Sunday) with at least one workout, up to this week (or last week if none yet). */
export async function weekStreak(): Promise<number> {
    const rows: { started_at: string }[] = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').select('started_at');
    const monday = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
    const weeks = new Set(rows.map((r) => monday(new Date(String(r.started_at).replace(' ', 'T') + 'Z'))));
    const cursor = new Date();
    if (!weeks.has(monday(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 7);
    let streak = 0;
    while (weeks.has(monday(cursor))) { streak++; cursor.setUTCDate(cursor.getUTCDate() - 7); }
    return streak;
}

/** The last workouts of one exercise, newest first: date, working sets and best e1RM of the day. */
export async function exerciseHistory(exerciseId: number, limit = 10) {
    const rows: any[] = await mine('workout_sets').join('workouts', 'workouts.id', 'workout_sets.workout_id')
        .where('workout_sets.exercise_id', exerciseId).where('workout_sets.is_archived', false).whereNotNull('workouts.ended_at')
        .orderBy([{ column: 'workouts.started_at', order: 'desc' }, { column: 'workout_sets.set_number' }])
        .select('workouts.id', 'workouts.started_at', 'workout_sets.weight', 'workout_sets.reps', 'workout_sets.rpe', 'workout_sets.heart_rate', 'workout_sets.is_warmup', 'workout_sets.e1rm');
    const days = new Map<number, { started_at: string; sets: { weight: number | null; reps: number | null; rpe: number | null; heart_rate: number | null; is_warmup: boolean }[]; e1rm: number | null }>();
    for (const row of rows) {
        if (!days.has(row.id)) { if (days.size >= limit) break; days.set(row.id, { started_at: row.started_at, sets: [], e1rm: null }); }
        const day = days.get(row.id)!;
        day.sets.push({ weight: row.weight, reps: row.reps, rpe: row.rpe, heart_rate: row.heart_rate, is_warmup: Boolean(row.is_warmup) });
        if (!row.is_warmup && row.e1rm && row.e1rm > (day.e1rm ?? 0)) day.e1rm = row.e1rm;
    }
    return [...days.values()];
}

/** Minutes spent training over a 7-day window (the last 7 days, or the 7 days ending `offset` days ago). */
export async function trainingMinutes(offset = 0): Promise<number> {
    const rows: { started_at: string; ended_at: string }[] = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at')
        .where('started_at', '>=', daysAgo(7 + offset)).where('started_at', '<=', daysAgo(offset)).select('started_at', 'ended_at');
    const time = (value: string) => new Date(String(value).replace(' ', 'T') + 'Z').getTime();
    return Math.round(rows.reduce((sum, row) => sum + Math.max(0, time(row.ended_at) - time(row.started_at)), 0) / 60000);
}
