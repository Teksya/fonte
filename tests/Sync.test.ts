// Delta sync with the iPhone app (src/sync.ts): what the phone sends is applied, what changed on the site comes back,
// rows are matched by uuid, the newest modification wins, deletions go both ways, first sync merges by name.
import './setup.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { db, migrate, mine } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import { loadSettings } from '../src/settings.ts';
import { e1rm } from '../src/gym.ts';
import { addExercise, finishWorkout, logSet, startWorkout } from '../src/session.ts';
import { archiveWorkouts, restoreWorkouts } from '../src/cleanup.ts';
import { sync, parseTime, isoTime, type SyncResponse } from '../src/sync.ts';

let user: number;
const as = <T>(fn: () => Promise<T>): Promise<T> => withUser(user, fn);
const id = () => randomUUID().toUpperCase();
/** A date as the phone encodes it: ISO 8601 with milliseconds, without a time zone (UTC). */
const phoneDate = (ms: number) => new Date(ms).toISOString().replace('Z', '');
const DAY = 86_400_000;
let cursor: string | null = null;

/** One sync, as the phone does it: its changes and its cursor; keeps the new cursor. */
async function phoneSync(changes: Record<string, unknown> = {}): Promise<SyncResponse> {
    const answer = await as(() => sync({ since: cursor, ...changes }));
    cursor = answer.cursor;
    return answer;
}

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Iris', email: 'iris@sync.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(user);
    await loadSettings(user);
});
after(() => db.destroy());

const curl = id(), squat = id(), push = id(), workout = id(), set1 = id(), set2 = id(), set3 = id(), metric = id(), food = id(), myFood = id();

test('dates: the phone\'s format (no time zone) is UTC; the server answers in ISO 8601 to the second', () => {
    assert.equal(parseTime('2026-12-10T18:00:00.250'), Date.parse('2026-12-10T18:00:00.250Z'));
    assert.equal(parseTime('2026-12-10T19:00:00+01:00'), Date.parse('2026-12-10T18:00:00Z'));
    assert.equal(parseTime('2026-12-10 18:00:00'), Date.parse('2026-12-10T18:00:00Z'));
    assert.equal(parseTime('hier'), null);
    assert.equal(isoTime('2026-12-10 18:00:00.999'), '2026-12-10T18:00:00Z');
});

test('the first sync applies what the phone sends, merges the exercises of the same name, and returns everything', async () => {
    const serverSquat = await as(() => mine('exercises').where('name', 'Squat').first());
    const started = Date.parse('2026-12-10T18:00:00Z');
    const answer = await phoneSync({
        exercises: [
            { uuid: curl, name: 'Curl incliné', muscle: 'biceps', equipment: 'halteres', kind: 'weight', level: 'debutant', rest_seconds: 90, rep_min: 8, rep_max: 12, increment_kg: 1, is_archived: false, updated_at: phoneDate(Date.now() - DAY) },
            // Same name as the site's catalog: the site's row stays, with its own uuid.
            { uuid: squat, name: 'squat', muscle: 'quadriceps', equipment: 'barre', kind: 'weight', level: 'intermediaire', rest_seconds: 200, rep_min: 5, rep_max: 8, increment_kg: 2.5, is_archived: false, updated_at: phoneDate(Date.now() - DAY) },
        ],
        routines: [{ uuid: push, name: 'Bras', sort: 0, is_archived: false, updated_at: phoneDate(Date.now() - DAY), items: [
            { exercise_uuid: curl, sort: 0, sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90 },
            { exercise_uuid: squat, sort: 1, sets: 4 },
        ] }],
        workouts: [{ uuid: workout, routine_uuid: push, name: 'Bras', started_at: phoneDate(started), ended_at: phoneDate(started + 3_600_000), notes: 'Bien', updated_at: phoneDate(started + 3_600_000), entries: [
            { exercise_uuid: curl, position: 0, target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90, sets: [
                { uuid: set1, position: 0, weight: 10, reps: 12, type: 'warmup', done_at: phoneDate(started + 60_000) },
                { uuid: set2, position: 1, weight: 14, reps: 10, rpe: 8, heart_rate: 120.4, type: 'normal', done_at: phoneDate(started + 300_000) },
            ] },
            { exercise_uuid: squat, position: 1, target_sets: 4, rep_min: 5, rep_max: 8, rest_seconds: 180, sets: [
                { uuid: set3, position: 0, weight: 100, reps: 6, type: 'drop', done_at: phoneDate(started + 900_000) },
            ] },
        ] }],
        body_metrics: [{ uuid: metric, date: '2026-12-10', weight_kg: 80.5, updated_at: phoneDate(Date.now() - DAY) }],
        food_entries: [{ uuid: food, date: '2026-12-10', meal: 'diner', label: 'Riz, 200 g', kcal: 260.4, protein: 5.42, carbs: 56, fat: 0.6, created_at: phoneDate(started), updated_at: phoneDate(Date.now() - DAY) }],
        my_foods: [{ uuid: myFood, name: 'Whey vanille', kcal: 380, protein: 78, carbs: 6, fat: 5, updated_at: phoneDate(Date.now() - DAY) }],
    });
    assert.match(answer.cursor ?? '', /^r\d+$/);
    assert.deepEqual(answer.rejected, []);

    await as(async () => {
        const exercises = await mine('exercises').where('name', 'Curl incliné');
        assert.equal(exercises.length, 1);
        assert.equal(exercises[0].uuid, curl.toLowerCase(), 'uuids are kept in lower case');
        assert.equal((await mine('exercises').whereRaw('lower(name) = ?', ['squat'])).length, 1, 'merged, not duplicated');

        const routine = await mine('routines').where('uuid', push.toLowerCase()).first();
        const items = await mine('routine_exercises').where('routine_id', routine.id).orderBy('sort');
        assert.deepEqual(items.map((item: any) => item.exercise_id), [exercises[0].id, serverSquat.id], 'the merged exercise is the site\'s');

        const w = await mine('workouts').where('uuid', workout.toLowerCase()).first();
        assert.equal(w.routine_id, routine.id);
        assert.equal(w.started_at, '2026-12-10 18:00:00');
        assert.equal(w.ended_at, '2026-12-10 19:00:00');
        assert.deepEqual(JSON.parse(w.plan).map((p: any) => [p.exercise_id, p.sets]), [[exercises[0].id, 3], [serverSquat.id, 4]]);
        const sets = await mine('workout_sets').where('workout_id', w.id).orderBy(['exercise_order', 'set_number']);
        assert.deepEqual(sets.map((s: any) => [s.exercise_order, s.set_number, s.weight, s.reps, Boolean(s.is_warmup), s.set_type]),
            [[0, 1, 10, 12, true, 'warmup'], [0, 2, 14, 10, false, 'normal'], [1, 1, 100, 6, false, 'drop']]);
        assert.equal(sets[0].e1rm, null, 'no 1RM for a warm-up set');
        assert.equal(sets[1].e1rm, e1rm(14, 10), 'the 1RM is computed as when the site logs a set');
        assert.equal(sets[1].heart_rate, 120);
        assert.equal(sets[2].uuid, set3.toLowerCase());

        const entry = await mine('food_entries').where('uuid', food.toLowerCase()).first();
        assert.equal(entry.kcal, 260);
        assert.equal(entry.protein, 5.4);
        const mine2 = await mine('my_foods').where('uuid', myFood.toLowerCase()).first();
        assert.equal(mine2.search, 'whey vanille');
    });

    // The answer: everything (first sync), what was just sent included, as the server stores it.
    const squats = answer.exercises.filter((x) => String(x.name).toLowerCase() === 'squat');
    assert.equal(squats.length, 1);
    assert.equal(squats[0].uuid, serverSquat.uuid, 'the phone adopts the site\'s uuid');
    assert.equal(squats[0].rest_seconds, serverSquat.rest_seconds, 'a merged row keeps the site\'s version');
    assert.equal(squats[0].name, 'Squat');
    assert.ok(answer.exercises.length > 20, 'the whole catalog of the account');
    assert.equal(typeof answer.exercises[0].is_archived, 'boolean');
    const w = answer.workouts.find((x) => x.uuid === workout.toLowerCase())!;
    assert.equal(w.started_at, '2026-12-10T18:00:00Z');
    assert.equal(w.routine_uuid, push.toLowerCase());
    assert.deepEqual(w.entries.map((e: any) => e.exercise_uuid), [curl.toLowerCase(), serverSquat.uuid]);
    assert.deepEqual(w.entries[0].sets.map((s: any) => [s.uuid, s.position, s.type]), [[set1.toLowerCase(), 0, 'warmup'], [set2.toLowerCase(), 1, 'normal']]);
    assert.equal(w.entries[1].sets[0].type, 'drop');
    assert.equal(answer.body_metrics.length, 1);
    assert.equal(answer.food_entries[0].kcal, 260);
    assert.equal(answer.my_foods[0].name, 'Whey vanille');
    assert.ok(answer.routines.some((r) => r.uuid === push.toLowerCase() && r.items.length === 2));
});

test('a sync with nothing new returns nothing; a change on the site comes back, the newest one', async () => {
    const quiet = await phoneSync();
    for (const key of ['exercises', 'routines', 'workouts', 'body_metrics', 'food_entries', 'my_foods', 'deleted'] as const) assert.equal(quiet[key].length, 0, key);

    // Edited on the site (any code path): the triggers give it a new revision and a new modification date.
    await as(() => mine('body_metrics').where('uuid', metric.toLowerCase()).update({ weight_kg: 81 }));
    await as(() => mine('workout_sets').where('uuid', set2.toLowerCase()).update({ reps: 11 }));
    // Not a synced column: nothing to send.
    await as(() => mine('workouts').where('uuid', workout.toLowerCase()).update({ ai_summary: 'Bilan' }));
    const answer = await phoneSync();
    assert.deepEqual(answer.body_metrics.map((m) => m.weight_kg), [81]);
    assert.ok(Date.parse(answer.body_metrics[0].updated_at) > Date.now() - 60_000, 'modified now');
    assert.equal(answer.workouts.length, 1, 'a set changed: its workout comes back');
    assert.equal(answer.workouts[0].entries[0].sets[1].reps, 11);
    assert.equal(answer.exercises.length, 0);

    // The phone sends an older version: the site keeps its own and sends it back.
    const older = await phoneSync({ body_metrics: [{ uuid: metric, date: '2026-12-10', weight_kg: 79, updated_at: phoneDate(Date.now() - DAY) }] });
    assert.deepEqual(older.body_metrics.map((m) => m.weight_kg), [81]);
    assert.equal((await as(() => mine('body_metrics').where('uuid', metric.toLowerCase()).first())).weight_kg, 81);
    // A newer one wins.
    const newer = await phoneSync({ body_metrics: [{ uuid: metric, date: '2026-12-11', weight_kg: 79.5, updated_at: phoneDate(Date.now()) }] });
    const row = await as(() => mine('body_metrics').where('uuid', metric.toLowerCase()).first());
    assert.equal(row.weight_kg, 79.5);
    assert.equal(row.date, '2026-12-11');
    assert.deepEqual(newer.body_metrics.map((m) => m.weight_kg), [79.5], 'sent back as stored');

    // Measurements go both ways; an app that sends none leaves the site's alone.
    const measured = await phoneSync({ body_metrics: [{ uuid: metric, date: '2026-12-11', weight_kg: 79.5, measurements: { arm_cm: 38.5, chest_cm: 104 }, updated_at: phoneDate(Date.now() + 1000) }] });
    assert.equal(measured.body_metrics[0].measurements.arm_cm, 38.5);
    assert.equal(measured.body_metrics[0].measurements.calf_cm, null);
    await phoneSync({ body_metrics: [{ uuid: metric, date: '2026-12-11', weight_kg: 79, updated_at: phoneDate(Date.now() + 2000) }] });
    const kept = await as(() => mine('body_metrics').where('uuid', metric.toLowerCase()).first());
    assert.equal(kept.weight_kg, 79);
    assert.equal(kept.chest_cm, 104);
});

test('a workout edited on the phone keeps the sets the site knows, drops the removed ones', async () => {
    const started = Date.parse('2026-12-10T18:00:00Z');
    await phoneSync({ workouts: [{ uuid: workout, routine_uuid: push, name: 'Bras du jeudi', started_at: phoneDate(started), ended_at: phoneDate(started + 3_000_000), updated_at: phoneDate(Date.now()), entries: [
        { exercise_uuid: curl, position: 0, target_sets: 3, sets: [{ uuid: set2, position: 0, weight: 16, reps: 8, type: 'failure' }] },
    ] }] });
    await as(async () => {
        const w = await mine('workouts').where('uuid', workout.toLowerCase()).first();
        assert.equal(w.name, 'Bras du jeudi');
        assert.equal(w.ai_summary, 'Bilan', 'what only the site has stays');
        const sets = await mine('workout_sets').where('workout_id', w.id);
        assert.equal(sets.length, 1);
        assert.equal(sets[0].uuid, set2.toLowerCase());
        assert.equal(sets[0].set_type, 'failure');
        assert.equal(sets[0].e1rm, e1rm(16, 8));
        assert.equal(sets[0].done_at, '2026-12-10 18:00:00', 'no time: the start of the workout');
    });
});

test('deletions go both ways; an exercise with history is archived instead', async () => {
    await as(() => mine('food_entries').where('uuid', food.toLowerCase()).delete());
    const answer = await phoneSync();
    assert.deepEqual(answer.deleted, [{ kind: 'food_entry', uuid: food.toLowerCase() }]);

    const lonely = id();
    await phoneSync({ exercises: [{ uuid: lonely, name: 'Exercice sans séance', muscle: 'dos', updated_at: phoneDate(Date.now()) }] });
    const deletion = await phoneSync({ deleted: [
        { kind: 'exercise', uuid: curl.toLowerCase() }, { kind: 'exercise', uuid: lonely.toLowerCase() },
        { kind: 'my_food', uuid: myFood.toLowerCase() }, { kind: 'routine', uuid: push.toLowerCase() }, { kind: 'body_metric', uuid: metric.toLowerCase() },
    ] });
    await as(async () => {
        const kept = await mine('exercises').where('uuid', curl.toLowerCase()).first();
        assert.equal(Boolean(kept.is_archived), true, 'its sets stay in the history');
        assert.equal(await mine('exercises').where('uuid', lonely.toLowerCase()).first(), undefined);
        assert.equal(await mine('my_foods').where('uuid', myFood.toLowerCase()).first(), undefined);
        assert.equal(await mine('routines').where('uuid', push.toLowerCase()).first(), undefined);
        assert.equal((await mine('workouts').where('uuid', workout.toLowerCase()).first()).routine_id, null, 'the workout stays, unlinked');
        assert.equal(await mine('body_metrics').where('uuid', metric.toLowerCase()).first(), undefined);
    });
    assert.ok(deletion.exercises.some((x) => x.uuid === curl.toLowerCase() && x.is_archived === true), 'the phone gets the archived exercise back');
    assert.ok(deletion.workouts.some((x) => x.uuid === workout.toLowerCase() && x.routine_uuid === null));
});

test('archived workouts are deleted for the phone, and come back when restored; a workout in progress stays on the site', async () => {
    const workoutId = (await as(() => mine('workouts').where('uuid', workout.toLowerCase()).first('id'))).id;
    await as(() => archiveWorkouts([workoutId]));
    let answer = await phoneSync();
    assert.deepEqual(answer.deleted, [{ kind: 'workout', uuid: workout.toLowerCase() }]);
    assert.equal(answer.workouts.length, 0);
    await as(() => restoreWorkouts([workoutId]));
    answer = await phoneSync();
    assert.deepEqual(answer.workouts.map((w) => w.uuid), [workout.toLowerCase()]);
    assert.equal(answer.deleted.length, 0, 'no stale deletion');

    const live = await as(async () => {
        const liveId = await startWorkout(null);
        await addExercise(liveId, (await mine('exercises').where('name', 'Squat').first()).id);
        await logSet(liveId, { client_id: 'live-1', order: 0, set_number: 1, weight: 100, reps: 5 });
        return liveId;
    });
    answer = await phoneSync();
    assert.equal(answer.workouts.length, 0, 'not sent while in progress');
    await as(() => finishWorkout(live, null));
    answer = await phoneSync();
    assert.equal(answer.workouts.length, 1, 'sent once finished');
    assert.equal(answer.workouts[0].entries[0].sets[0].weight, 100);
});

test('a routine or workout using an exercise unknown to the site is left aside, never half applied', async () => {
    const ghost = id();
    const answer = await phoneSync({ routines: [{ uuid: id(), name: 'Fantôme', items: [{ exercise_uuid: ghost }], updated_at: phoneDate(Date.now()) }] });
    assert.equal(answer.rejected.length, 1);
    assert.equal(answer.rejected[0].kind, 'routine');
    assert.equal(await as(() => mine('routines').where('name', 'Fantôme').first()), undefined);
});

test('an unknown cursor asks the phone to start over; the first sync merges a workout of the same start', async () => {
    const reset = await as(() => sync({ since: '2026-12-01T00:00:00Z', body_metrics: [{ uuid: id(), date: '2026-12-01', weight_kg: 70 }] }));
    assert.equal(reset.reset, true);
    assert.equal(reset.cursor, null);
    assert.equal(await as(() => mine('body_metrics').where('weight_kg', 70).first()), undefined, 'nothing applied');

    // A workout logged on the site; the phone has the same one under another uuid (a sync with a lost server).
    const siteUuid = await as(async () => {
        const [wid] = await mine('workouts').insert({ name: 'Jambes', started_at: '2026-11-02 17:00:00', ended_at: '2026-11-02 18:00:00', plan: '[]', created_at: '2026-11-02 18:00:00', updated_at: '2026-11-02 18:00:00' });
        return (await mine('workouts').where('id', wid).first('uuid')).uuid as string;
    });
    const phoneUuid = id();
    const first = await as(() => sync({ since: null, workouts: [{ uuid: phoneUuid, name: 'Jambes', started_at: '2026-11-02T17:00:00.400', ended_at: '2026-11-02T18:00:00.000', updated_at: '2026-11-02T18:00:00.000', entries: [] }] }));
    assert.equal((await as(() => mine('workouts').where('started_at', '2026-11-02 17:00:00'))).length, 1, 'no duplicate');
    assert.ok(first.workouts.some((w) => w.uuid === phoneUuid.toLowerCase()), 'the site took the phone\'s uuid');
    assert.ok(first.deleted.some((d) => d.uuid === siteUuid), 'the old uuid is deleted for other devices');
    assert.ok(!first.deleted.some((d) => d.uuid === phoneUuid.toLowerCase()));
});

test('rows created on the site get a uuid; the catalog template has none', async () => {
    await as(async () => {
        await mine('food_entries').insert({ date: '2026-12-12', label: 'Pomme', kcal: 80, created_at: '2026-12-12 10:00:00' });
        const row = await mine('food_entries').where('label', 'Pomme').first();
        assert.match(row.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.ok(row.updated_at);
    });
    assert.equal((await db('exercises').whereNull('user_id').whereNotNull('uuid')).length, 0);
});

test('a backup restored in the same account keeps the uuids: the phone gets its rows back, not deletions', async () => {
    const { exportBackup, restoreBackup } = await import('../src/backup.ts');
    await phoneSync();
    const backup = await as(() => exportBackup());
    await as(() => restoreBackup(JSON.parse(JSON.stringify(backup))));
    const answer = await phoneSync();
    assert.ok(answer.workouts.some((w) => w.uuid === workout.toLowerCase()));
    assert.deepEqual(answer.deleted.filter((d) => d.uuid === workout.toLowerCase()), [], 'not deleted for the phone');
    assert.equal(answer.deleted.length, 0);
});
