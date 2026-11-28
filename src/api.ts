// JSON endpoints used by the phone outside of the panel pages: offline workout (snapshot and sync), push subscriptions,
// history export and backups. Every route runs as the signed-in user (middleware of server.ts).
import express, { type Request, type Response, type NextFunction } from 'express';
import { currentUserId } from './context.ts';
import { mine } from './database.ts';
import { now } from './gym.ts';
import { activeWorkout, finishWorkout, logSet, sessionState, startWorkout } from './session.ts';
import { deleteSubscription, saveSubscription, sendPush } from './push.ts';
import { exportHistoryCsv } from './history.ts';
import { exportBackup } from './backup.ts';

export const api = express.Router();
api.use(express.json({ limit: '2mb' }));

/** Signed-in users only; writes must come from our own scripts (JSON + custom header: no cross-site form can send them). */
function guard(req: Request, res: Response, next: NextFunction): void {
    if (currentUserId() === null) { res.status(401).json({ error: 'Non connecté' }); return; }
    if (req.method !== 'GET' && (req.get('x-muscu') !== '1' || !req.is('application/json'))) { res.status(403).json({ error: 'Requête refusée' }); return; }
    next();
}
api.use(guard);

/** What the offline page needs: the workout in progress, or the routines to start one. */
api.get('/session', async (_req, res) => {
    const state = await sessionState();
    const routines: any[] = await mine('routines').whereNull('archived_at').orderBy(['sort', 'id']).select('id', 'name');
    const plans = [];
    for (const routine of routines) {
        const items: any[] = await mine('routine_exercises').join('exercises', 'exercises.id', 'routine_exercises.exercise_id')
            .where('routine_id', routine.id).orderBy('routine_exercises.sort')
            .select('exercises.id as exercise_id', 'exercises.name', 'exercises.kind', 'routine_exercises.sets',
                'routine_exercises.rep_min', 'routine_exercises.rep_max', 'routine_exercises.rest_seconds',
                'exercises.rep_min as ex_min', 'exercises.rep_max as ex_max', 'exercises.rest_seconds as ex_rest');
        const exercises = [];
        for (const [order, item] of items.entries()) {
            // Last working weight, to prefill the sets.
            const last = await mine('workout_sets').where({ exercise_id: item.exercise_id, is_warmup: false }).where('workout_sets.is_archived', false)
                .orderBy('done_at', 'desc').first('weight', 'reps');
            exercises.push({
                order, exercise_id: item.exercise_id, name: item.name, kind: item.kind, target_sets: item.sets,
                rep_min: item.rep_min ?? item.ex_min, rep_max: item.rep_max ?? item.ex_max, rest: item.rest_seconds ?? item.ex_rest,
                last_weight: last?.weight ?? null, last_reps: last?.reps ?? null,
            });
        }
        plans.push({ id: routine.id, name: routine.name, exercises });
    }
    const active = state.active && {
        id: state.active.id, name: state.active.name, started_at: state.active.started_at,
        exercises: state.active.exercises.map((x) => ({
            order: x.order, exercise_id: x.exercise_id, name: x.name, kind: x.kind, target_sets: x.target_sets,
            rep_min: x.rep_min, rep_max: x.rep_max, rest: x.rest,
            last_weight: x.suggestion?.weight ?? x.previous[0]?.weight ?? null, last_reps: x.suggestion?.reps ?? x.previous[0]?.reps ?? null,
            sets: x.sets.filter((s) => !s.is_warmup).map((s) => ({ client_id: s.client_id, set_number: s.set_number, weight: s.weight, reps: s.reps, rpe: s.rpe })),
        })),
    };
    res.json({ user: currentUserId(), saved_at: now(), active, routines: plans, next_routine_id: state.nextRoutineId });
});

type OfflineSet = { client_id: string; order: number; set_number: number; weight: unknown; reps: unknown; rpe?: unknown };
type SyncBody = { user?: number; start?: { routine_id: number | null; started_at: string } | null; sets?: OfflineSet[]; finish?: { notes?: string | null; ended_at?: string } | null };

/** Uploads what was logged offline. Idempotent: resending the same sets updates them. */
api.post('/sync', async (req, res) => {
    const body = (req.body ?? {}) as SyncBody;
    if (body.user !== undefined && body.user !== currentUserId()) { res.status(409).json({ error: 'Ces séries ont été enregistrées avec un autre compte.' }); return; }
    const dbTime = (iso: unknown) => {
        const date = new Date(String(iso));
        return Number.isFinite(date.getTime()) && date.getTime() <= Date.now() + 60_000 ? date.toISOString().slice(0, 19).replace('T', ' ') : now();
    };
    let workout = await activeWorkout();
    if (!workout && body.start) {
        const routineId = body.start.routine_id === null ? null : Number(body.start.routine_id);
        const id = await startWorkout(Number.isInteger(routineId) && routineId! > 0 ? routineId : null);
        await mine('workouts').where('id', id).update({ started_at: dbTime(body.start.started_at) });
        workout = await activeWorkout();
    }
    if (!workout) { res.status(409).json({ error: 'Aucune séance en cours à compléter.' }); return; }
    let saved = 0;
    for (const set of (body.sets ?? []).slice(0, 500)) {
        if (typeof set?.client_id !== 'string' || !Number.isInteger(Number(set.order))) continue;
        try { await logSet(workout.id, { client_id: set.client_id, order: Number(set.order), set_number: Number(set.set_number), weight: set.weight, reps: set.reps, rpe: set.rpe }); saved++; } catch { /* unknown exercise order: skipped */ }
    }
    if (body.finish) {
        await finishWorkout(workout.id, typeof body.finish.notes === 'string' ? body.finish.notes : null);
        if (body.finish.ended_at) await mine('workouts').where('id', workout.id).whereNotNull('ended_at').update({ ended_at: dbTime(body.finish.ended_at) });
    }
    res.json({ ok: true, workout_id: workout.id, saved });
});

// ---------- Rest notifications ----------

api.post('/push/subscribe', async (req, res) => {
    res.status((await saveSubscription(req.body)) ? 200 : 422).json({ ok: true });
});

api.delete('/push/subscribe', async (req, res) => {
    await deleteSubscription((req.body as { endpoint?: unknown })?.endpoint);
    res.json({ ok: true });
});

api.post('/push/test', async (_req, res) => {
    const sent = await sendPush(currentUserId()!, { title: 'Notifications activées', body: 'Tu seras prévenu à la fin de chaque repos.' });
    res.status(sent ? 200 : 404).json({ sent });
});

const today = () => new Date().toISOString().slice(0, 10);

/** History of the finished workouts, one line per set (opens in Excel, Numbers, Google Sheets; re-importable). */
api.get('/export/historique.csv', async (_req, res) => {
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Cache-Control', 'no-store')
        .attachment(`muscu-historique-${today()}.csv`).send(await exportHistoryCsv());
});

/** Full personal backup (exercises, routines, workouts, measurements, coach), restorable from the "Mes données" page. */
api.get('/export/sauvegarde.json', async (_req, res) => {
    res.set('Content-Type', 'application/json; charset=utf-8').set('Cache-Control', 'no-store')
        .attachment(`muscu-sauvegarde-${today()}.json`).send(JSON.stringify(await exportBackup()));
});
