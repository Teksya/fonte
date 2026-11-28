// Archiving, restoring and deleting routines and workouts. Used by the pages and by the AI coach (after the user confirms).
import { db, mine, own } from './database.ts';
import { now } from './gym.ts';
import { logPastWorkout, type PastWorkout } from './pastWorkout.ts';

export async function archiveRoutines(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return mine('routines').whereIn('id', ids).whereNull('archived_at').update({ archived_at: now(), updated_at: now() });
}

export async function restoreRoutines(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return mine('routines').whereIn('id', ids).whereNotNull('archived_at').update({ archived_at: null, updated_at: now() });
}

/** Deletes routines; the workouts done with them stay in the history (their link is cleared). */
export async function deleteRoutines(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return db.transaction(async (trx): Promise<number> => {
        await mine('workouts', trx).whereIn('routine_id', ids).update({ routine_id: null });
        await mine('routine_exercises', trx).whereIn('routine_id', ids).delete();
        return Number(await mine('routines', trx).whereIn('id', ids).delete());
    });
}

export async function archiveWorkouts(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return db.transaction(async (trx): Promise<number> => {
        const count = await mine('workouts', trx).whereIn('id', ids).whereNull('archived_at').whereNotNull('ended_at').update({ archived_at: now() });
        await mine('workout_sets', trx).whereIn('workout_id', ids).update({ is_archived: true });
        return count;
    });
}

export async function restoreWorkouts(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return db.transaction(async (trx): Promise<number> => {
        const count = await mine('workouts', trx).whereIn('id', ids).whereNotNull('archived_at').update({ archived_at: null });
        await mine('workout_sets', trx).whereIn('workout_id', ids).update({ is_archived: false });
        return count;
    });
}

export async function deleteWorkouts(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    return db.transaction(async (trx): Promise<number> => {
        await mine('workout_sets', trx).whereIn('workout_id', ids).delete();
        return Number(await mine('workouts', trx).whereIn('id', ids).delete());
    });
}

/** Finished workouts, all or before a date (YYYY-MM-DD), archived or not. */
export async function workoutIds(scope: { before?: string | null; archived?: boolean }): Promise<number[]> {
    const query = mine('workouts').whereNotNull('ended_at');
    if (scope.before) query.where('started_at', '<', `${scope.before} 00:00:00`);
    if (scope.archived === true) query.whereNotNull('archived_at');
    if (scope.archived === false) query.whereNull('archived_at');
    return (await query.pluck('id')).map(Number);
}

/** Fresh start: every active routine and every finished workout go to the archives (nothing is lost). */
export async function freshStart(): Promise<{ routines: number; workouts: number }> {
    const routines = await archiveRoutines((await mine('routines').whereNull('archived_at').pluck('id')).map(Number));
    const workouts = await archiveWorkouts(await workoutIds({ archived: false }));
    return { routines, workouts };
}

export async function resetProfile(): Promise<number> {
    return mine('coach_profile').delete();
}

// ---------- Actions asked by the coach, run once the user confirms ----------

export type CoachActionKind = 'archive_routines' | 'delete_routines' | 'archive_workouts' | 'delete_workouts' | 'fresh_start' | 'reset_profile' | 'log_workout';
export type CoachActionPayload = { routineIds?: number[]; workoutIds?: number[]; workout?: PastWorkout };

export const DESTRUCTIVE: CoachActionKind[] = ['delete_routines', 'delete_workouts', 'reset_profile'];

export async function runCoachAction(id: number): Promise<{ status: string; result: string }> {
    const action = await mine('coach_actions').where('id', id).first();
    if (!action) throw new Error('Action introuvable');
    if (action.status !== 'pending') return { status: action.status, result: action.result ?? '' };
    const payload: CoachActionPayload = JSON.parse(action.payload);
    let result: string;
    switch (action.kind as CoachActionKind) {
        case 'archive_routines': result = `${await archiveRoutines(payload.routineIds ?? [])} séance(s) type archivée(s).`; break;
        case 'delete_routines': result = `${await deleteRoutines(payload.routineIds ?? [])} séance(s) type supprimée(s).`; break;
        case 'archive_workouts': result = `${await archiveWorkouts(payload.workoutIds ?? [])} séance(s) de l'historique archivée(s).`; break;
        case 'delete_workouts': result = `${await deleteWorkouts(payload.workoutIds ?? [])} séance(s) de l'historique supprimée(s).`; break;
        case 'fresh_start': { const r = await freshStart(); result = `Nouveau départ : ${r.routines} séance(s) type et ${r.workouts} séance(s) archivées.`; break; }
        case 'reset_profile': result = `${await resetProfile()} information(s) du profil effacée(s).`; break;
        case 'log_workout': result = await logPastWorkout(payload.workout!); break;
        default: throw new Error('Action inconnue');
    }
    await mine('coach_actions').where('id', id).update({ status: 'done', result });
    return { status: 'done', result };
}

export async function cancelCoachAction(id: number): Promise<{ status: string; result: string }> {
    await mine('coach_actions').where({ id, status: 'pending' }).update({ status: 'cancelled', result: 'Annulé.' });
    const action = await mine('coach_actions').where('id', id).first();
    return { status: action?.status ?? 'cancelled', result: action?.result ?? 'Annulé.' };
}
