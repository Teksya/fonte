// Workouts done without the app, added to the history by the coach after the user confirms.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import { loadSettings } from '../src/settings.ts';
import { cancelCoachAction, runCoachAction } from '../src/cleanup.ts';
import { describePastWorkout, localToUtc, normalizePastWorkout, pastWorkoutProblem, type PastWorkout } from '../src/pastWorkout.ts';

let user: number;
const pull = (extra: Partial<PastWorkout> = {}): PastWorkout => ({
    name: 'Pull', date: '2026-11-26', start: '18:00', minutes: 70, notes: 'Échec à 45 kg au tirage',
    exercises: [
        { exercise: 'Tirage vertical', muscle: 'dos', kind: 'weight', sets: [
            { weight: 20, reps: 12, rpe: null, warmup: true },
            { weight: 35, reps: 12, rpe: 8, warmup: false },
            { weight: 45, reps: 0, rpe: null, warmup: false },
        ] },
        { exercise: 'Vélo elliptique test', muscle: 'cardio', kind: 'cardio', sets: [{ weight: null, reps: 20, rpe: null, warmup: false }] },
    ],
    ...extra,
});
const propose = async (workout: PastWorkout) =>
    Number((await db('coach_actions').insert({ user_id: user, kind: 'log_workout', payload: JSON.stringify({ workout }), summary: describePastWorkout(workout), status: 'pending', created_at: '2026-11-28 10:00:00' }))[0]);

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Olivier', email: 'past@workout.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(user);
    await loadSettings(user, true);
});
after(() => db.destroy());

test('a local time becomes UTC, winter and summer time', () => {
    assert.equal(localToUtc('2026-11-26', '18:00'), '2026-11-26 17:00:00');
    assert.equal(localToUtc('2026-07-01', '18:00'), '2026-07-01 16:00:00');
});

test('a workout in the future or without sets is refused', () => {
    assert.match(pastWorkoutProblem(pull({ date: '2099-01-01' }))!, /futur/);
    assert.match(pastWorkoutProblem(pull({ exercises: [] }))!, /Aucune série/);
    assert.match(pastWorkoutProblem(pull({ date: '26/11/2026' }))!, /AAAA-MM-JJ/);
    assert.equal(pastWorkoutProblem(pull()), null);
});

test('the input of the coach is checked and converted', () => {
    assert.equal(normalizePastWorkout(null), 'Entrée invalide.');
    assert.match(String(normalizePastWorkout({ exercises: 'non' })), /liste/);
    const workout = normalizePastWorkout({ date: '2026-11-26', minutes: '45', exercises: [{ exercise: ' Curl ', muscle: 'biceps', kind: 'bizarre', sets: [{ weight: '12.5', reps: 9.6 }, null] }] }) as PastWorkout;
    assert.equal(workout.name, 'Séance');
    assert.equal(workout.start, '18:00');
    assert.equal(workout.minutes, 45);
    assert.deepEqual(workout.exercises[0], { exercise: 'Curl', muscle: 'biceps', kind: 'weight', sets: [{ weight: 12.5, reps: 10, rpe: null, warmup: false }, { weight: null, reps: null, rpe: null, warmup: false }] });
});

test('the card lists every set', () => {
    const text = describePastWorkout(pull());
    assert.match(text, /Pull, jeudi 26 novembre à 18h00, 70 min/);
    assert.match(text, /Tirage vertical échauff\. 20 kg × 12, 35 kg × 12, 45 kg × 0/);
    assert.match(text, /\? km en 20 min/);
});

test('nothing is added until confirmed, then the workout and its sets are in the history', async () => {
    await withUser(user, async () => {
        const cancelled = await propose(pull({ start: '07:00' }));
        await cancelCoachAction(cancelled);
        assert.equal(Number((await db('workouts').where('user_id', user).count({ n: '*' }).first())?.n), 0);

        const id = await propose(pull());
        const result = await runCoachAction(id);
        assert.equal(result.status, 'done');
        assert.match(result.result, /4 série/);
        const workout = await db('workouts').where('user_id', user).first();
        assert.equal(workout.started_at, '2026-11-26 17:00:00');
        assert.equal(workout.ended_at, '2026-11-26 18:10:00');
        assert.equal(workout.notes, 'Échec à 45 kg au tirage');
        const sets = await db('workout_sets').where('workout_id', workout.id).orderBy(['exercise_order', 'set_number']);
        assert.equal(sets.length, 4);
        assert.equal(sets[0].e1rm, null, 'warm-up');
        assert.ok(Number(sets[1].e1rm) > 35, 'a real set has an estimated 1RM');
        assert.equal(sets[2].e1rm, null, 'a failed attempt is not a record');
        const cardio = await db('exercises').where({ user_id: user, name: 'Vélo elliptique test' }).first();
        assert.equal(cardio.kind, 'cardio', 'unknown exercises are created');

        const again = await runCoachAction(await propose(pull()));
        assert.match(again.result, /Déjà dans l'historique/);
        assert.equal(Number((await db('workouts').where('user_id', user).count({ n: '*' }).first())?.n), 1);
    });
});
