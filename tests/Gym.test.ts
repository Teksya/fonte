// Tests of the training logic and of the gym pages.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate, mine } from '../src/database.ts';
import { setFallbackUser, withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { e1rm } from '../src/gym.ts';
import { finishWorkout, logSet, sessionState, startWorkout } from '../src/session.ts';
import { ExerciseResource } from '../src/app/resources/ExerciseResource.ts';
import { RoutineResource } from '../src/app/resources/RoutineResource.ts';
import { WorkoutResource } from '../src/app/resources/WorkoutResource.ts';
import { BodyMetricResource } from '../src/app/resources/BodyMetricResource.ts';
import { Seance } from '../src/app/pages/Seance.ts';
import { Dashboard } from '../src/app/pages/Dashboard.ts';
import { Coach } from '../src/app/pages/Coach.ts';
import { recentRecords } from '../src/stats.ts';

let bench: number;
let adminId: number;
let routine: number;

before(async () => {
    await migrate();
    [adminId] = await db('users').insert({ name: 'Moi', email: 'moi@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'admin' });
    setCurrentPanel(panel);
    actingAs({ id: adminId, name: 'Moi', email: 'moi@example.test' });
    // Pages are mounted without an HTTP request: personal data is read for this user.
    setFallbackUser(adminId);
    await ensureCatalog(adminId);
    await (await import('../src/settings.ts')).loadSettings(adminId);
    bench = (await mine('exercises').where('name', 'Développé couché').first()).id;
    [routine] = await mine('routines').insert({ name: 'Push', sort: 1 });
    await mine('routine_exercises').insert({ routine_id: routine, exercise_id: bench, sort: 1, sets: 3 });
});
after(() => db.destroy());

test('e1rm uses the Epley formula', () => {
    assert.equal(e1rm(100, 1), 100);
    assert.equal(e1rm(100, 5), 116.7);
    assert.equal(e1rm(0, 5), 0);
});

test('a workout logs sets once per client id, then suggests more weight at the top of the range', async () => {
    const first = await startWorkout(routine);
    for (const n of [1, 2, 3]) await logSet(first, { client_id: `a${n}`, order: 0, set_number: n, weight: '80', reps: 8 });
    // Resent after a network failure: updated, not duplicated.
    await logSet(first, { client_id: 'a3', order: 0, set_number: 3, weight: '80', reps: 8 });
    assert.equal(Number((await mine('workout_sets').where('workout_id', first).count({ n: '*' }).first())?.n), 3);
    await finishWorkout(first, 'bien');

    const second = await startWorkout(routine);
    const state = await sessionState();
    assert.equal(state.active?.id, second);
    const exercise = state.active!.exercises[0];
    assert.equal(exercise.previous.length, 3);
    // Default range of the bench press is 5–8: all sets at 8 reps, so +2.5 kg.
    assert.deepEqual([exercise.suggestion?.weight, exercise.suggestion?.reps], [82.5, 5]);
    await logSet(second, { client_id: 'b1', order: 0, set_number: 1, weight: 82.5, reps: 8 });
    await finishWorkout(second, null);
    assert.equal((await recentRecords(30)).length, 1);
});

test('finishing a workout without sets deletes it', async () => {
    const id = await startWorkout(null);
    await finishWorkout(id, null);
    assert.equal(await mine('workouts').where('id', id).first(), undefined);
});

test('the pages open', async () => {
    for (const resource of [ExerciseResource, RoutineResource, WorkoutResource, BodyMetricResource]) {
        await livewire(resource.getPages().index).assertOk();
        await livewire(resource.getPages().create).assertOk();
    }
    await livewire(Seance).assertOk();
    await livewire(Dashboard).assertOk();
    await livewire(Coach).assertOk();
    // The live workout page, with a workout in progress.
    const id = await startWorkout(routine);
    await livewire(Seance).assertOk();
    await finishWorkout(id, null);
});

test('a routine is created with its exercises', async () => {
    await livewire(RoutineResource.getPages().create)
        .fillForm({ name: 'Jambes', items: { new1: { exercise_id: String(bench), sets: 4 } } })
        .call('create')
        .assertHasNoFormErrors();
    const created = await mine('routines').where('name', 'Jambes').first();
    assert.equal((await mine('routine_exercises').where('routine_id', created.id)).length, 1);
});

test('archiving takes workouts out of the stats, restoring brings them back', async () => {
    const { freshStart, restoreRoutines, restoreWorkouts, workoutIds } = await import('../src/cleanup.ts');
    const { weekSummary } = await import('../src/stats.ts');
    const before = await weekSummary();
    assert.ok(before.workouts > 0);
    const result = await freshStart();
    assert.ok(result.workouts > 0 && result.routines > 0);
    assert.equal((await weekSummary()).workouts, 0);
    assert.equal((await sessionState()).routines.length, 0);
    await restoreWorkouts(await workoutIds({ archived: true }));
    await restoreRoutines((await mine('routines').pluck('id')).map(Number));
    assert.equal((await weekSummary()).workouts, before.workouts);
});

test('a cleanup asked by the coach only runs once confirmed', async () => {
    const { runCoachAction, cancelCoachAction } = await import('../src/cleanup.ts');
    const ids = (await mine('routines').pluck('id')).map(Number);
    const [pending] = await mine('coach_actions').insert({ kind: 'delete_routines', payload: JSON.stringify({ routineIds: ids }), summary: 'test', created_at: '2026-01-01 00:00:00' });
    const [cancelled] = await mine('coach_actions').insert({ kind: 'reset_profile', payload: '{}', summary: 'test', created_at: '2026-01-01 00:00:00' });
    assert.equal((await mine('routines')).length, ids.length);
    assert.equal((await cancelCoachAction(cancelled)).status, 'cancelled');
    assert.equal((await runCoachAction(cancelled)).status, 'cancelled');
    assert.equal((await runCoachAction(pending)).status, 'done');
    assert.equal((await mine('routines')).length, 0);
    // The history stays, unlinked from the deleted routines.
    assert.ok((await mine('workouts')).length > 0);
    assert.equal((await runCoachAction(pending)).status, 'done');
});

test('a set said out loud fills and validates the next set, and the rest blocks the following one', async () => {
    const { Seance } = await import('../src/app/pages/Seance.ts');
    await mine('routines').update({ archived_at: null });
    const [routineId] = await mine('routines').insert({ name: 'Voix', sort: 9 });
    await mine('routine_exercises').insert({ routine_id: routineId, exercise_id: bench, sort: 1, sets: 3 });
    const workout = await startWorkout(routineId);
    const tester = livewire(Seance);
    await tester.assertOk();
    const page = tester.instance() as any;
    await page.voiceLog(0, '82,5 kilos, 6 reps, effort 8');
    let sets = await mine('workout_sets').where('workout_id', workout);
    assert.deepEqual(sets.map((s: any) => [s.weight, s.reps, s.rpe]), [[82.5, 6, 8]]);
    assert.ok(page.restUntil > Date.now());
    // During the rest, the next set is refused.
    await page.voiceLog(0, '82,5 kilos 6 reps');
    assert.equal((await mine('workout_sets').where('workout_id', workout)).length, 1);
    page.restUntil = null;
    await page.voiceLog(0, '80 x 7');
    sets = await mine('workout_sets').where('workout_id', workout).orderBy('set_number');
    assert.deepEqual(sets.map((s: any) => [s.set_number, s.weight, s.reps]), [[1, 82.5, 6], [2, 80, 7]]);
    await finishWorkout(workout, null);
});

test('the buttons of a workout cancelled elsewhere explain it and reload the page', async () => {
    const { Seance } = await import('../src/app/pages/Seance.ts');
    const { cancelWorkout } = await import('../src/session.ts');
    const workout = await startWorkout(null);
    const tester = livewire(Seance);
    await tester.assertOk();
    await cancelWorkout(workout);
    for (const action of ['finish', 'askCoach', 'replace0']) {
        await tester.mountAction(action).assertRedirect().assertNotified('Cette séance est terminée ou annulée');
    }
});

test('the heading of a workout shows the time since « Commencer », kept running in the browser', async () => {
    const { Seance, elapsedText } = await import('../src/app/pages/Seance.ts');
    assert.equal(elapsedText(0), '0:00');
    assert.equal(elapsedText(42_000), '0:42');
    assert.equal(elapsedText(7 * 60_000 + 5_000), '7:05');
    assert.equal(elapsedText(65 * 60_000), '1 h 05');
    const workout = await startWorkout(null);
    await mine('workouts').where('id', workout).update({ started_at: new Date(Date.now() - 12 * 60_000).toISOString().slice(0, 19).replace('T', ' ') });
    await livewire(Seance).assertOk().assertSeeHtml('data-elapsed-since=').assertSee('12:0');
    await mine('workouts').where('id', workout).delete();
});

test('the review of the last workout is made only when asked, and takes the width of the card', async () => {
    const { Seance } = await import('../src/app/pages/Seance.ts');
    process.env.COACH_API_KEY = 'test-key';
    const workout = await startWorkout(null);
    await mine('workout_sets').insert({ workout_id: workout, exercise_id: bench, set_number: 1, weight: 60, reps: 8 });
    await finishWorkout(workout, null);
    // The most recent of the workouts of this file, even if another one started in the same second.
    await mine('workouts').where('id', workout).update({ started_at: '2099-01-01 10:00:00', ended_at: '2099-01-01 11:00:00' });
    // Finishing does not call the coach: no review until asked.
    assert.equal((await mine('workouts').where('id', workout).first('ai_summary')).ai_summary, null);
    await livewire(Seance).assertOk().assertSee('Faire le bilan').assertDontSee('Refaire le bilan');
    await mine('workouts').where('id', workout).update({ ai_summary: JSON.stringify({ verdict: 'stable', headline: 'Séance courte', highlights: [], attention: null, next: [], sessions: [] }) });
    await livewire(Seance).assertOk().assertSee('Refaire le bilan').assertSee('Séance courte').assertSeeHtml('<div class="rv">');
    await mine('workouts').where('id', workout).delete();
    delete process.env.COACH_API_KEY;
});

test('the AI features can be switched off in Réglages', async () => {
    const { Reglages } = await import('../src/app/pages/Reglages.ts');
    const { Coach } = await import('../src/app/pages/Coach.ts');
    const { setAiEnabled, loadSettings, isAiEnabled } = await import('../src/settings.ts');
    const { coachEnabled } = await import('../src/coach.ts');
    process.env.COACH_API_KEY = 'test-key';
    await livewire(Reglages).assertOk();
    assert.equal(coachEnabled(), true);
    await setAiEnabled(false);
    await loadSettings();
    assert.equal(isAiEnabled(), false);
    assert.equal(coachEnabled(), false);
    assert.equal(Coach.canAccess(), false);
    await setAiEnabled(true);
    delete process.env.COACH_API_KEY;
});

test('the calendar feed lists the workouts done and the next ones of the rotation', async () => {
    const { calendarFeed } = await import('../src/calendar.ts');
    const { setSchedule } = await import('../src/settings.ts');
    const [a] = await mine('routines').insert({ name: 'Agenda A', sort: 1 });
    const [b] = await mine('routines').insert({ name: 'Agenda B', sort: 2 });
    await mine('routine_exercises').insert([{ routine_id: a, exercise_id: bench, sort: 1, sets: 3 }, { routine_id: b, exercise_id: bench, sort: 1, sets: 4 }]);
    await mine('routines').whereNotIn('id', [a, b]).update({ archived_at: '2026-01-01 00:00:00' });
    await setSchedule({ days: ['mo', 'th'], time: '18:30', duration: 60 });
    const ics = await calendarFeed('https://muscu.example');
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
    const planned = [...ics.matchAll(/DTSTART;TZID=Europe\/Paris:(\d{8})T183000/g)];
    assert.equal(planned.length, 16); // 2 days a week over 8 weeks
    assert.ok(ics.includes('SUMMARY:Agenda A (prévue)') && ics.includes('SUMMARY:Agenda B (prévue)'));
    assert.ok(ics.includes('DTEND;TZID=Europe/Paris:') && ics.includes('T193000'));
    assert.ok(ics.includes('séries faites'), 'workouts done are in the feed');
    assert.ok(ics.split('\r\n').every((line) => line.length <= 75));
});

test('each account only sees its own data', async () => {
    const [otherId] = await db('users').insert({ name: 'Autre', email: 'autre@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(otherId);
    const mineBefore = await sessionState();
    await withUser(otherId, async () => {
        const state = await sessionState();
        assert.equal(state.active, null);
        assert.equal(state.routines.length, 0, 'no routines of the other account');
        assert.equal((await mine('workouts')).length, 0);
        assert.equal((await mine('exercises')).length, (await db('exercises').whereNull('user_id')).length, 'own copy of the catalog');
        // Its own workout does not show up for the first account.
        const id = await startWorkout(null);
        assert.equal((await mine('workouts')).length, 1);
        await finishWorkout(id, null);
        const { weekSummary } = await import('../src/stats.ts');
        assert.equal((await weekSummary()).workouts, 0);
        // A record of the first account cannot be opened.
        const foreign = await db('workouts').where('user_id', adminId).first('id');
        await livewire(WorkoutResource.getPages().edit, { record: foreign.id }).assertStatus(404);
    });
    assert.deepEqual((await sessionState()).routines.map((r: any) => r.id), mineBefore.routines.map((r: any) => r.id));
});

test('the AI quotas stop a user at the limit, and everyone at the global ceiling', async () => {
    const { assertAiAllowed, recordAiUsage, AiLimitError } = await import('../src/quota.ts');
    process.env.AI_USER_DAILY_MESSAGES = '2';
    process.env.AI_DAILY_TOKENS_TOTAL = '1000000';
    const [userId] = await db('users').insert({ name: 'Quota', email: 'quota@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await withUser(userId, async () => {
        await assertAiAllowed('chat');
        await recordAiUsage('chat', { input_tokens: 1000, output_tokens: 200 });
        await recordAiUsage('chat', { input_tokens: 1000, output_tokens: 200 });
        await assert.rejects(assertAiAllowed('chat'), AiLimitError);
        await assertAiAllowed('review'); // other kinds keep their own quota
    });
    // The administrator has no personal quota…
    await recordAiUsage('chat', { input_tokens: 10, output_tokens: 10 });
    await recordAiUsage('chat', { input_tokens: 10, output_tokens: 10 });
    await recordAiUsage('chat', { input_tokens: 10, output_tokens: 10 });
    await assertAiAllowed('chat');
    // …but the app-wide ceiling stops everyone.
    await recordAiUsage('chat', { input_tokens: 1_000_000, output_tokens: 0 });
    await assert.rejects(assertAiAllowed('chat'), AiLimitError);
    delete process.env.AI_USER_DAILY_MESSAGES;
    delete process.env.AI_DAILY_TOKENS_TOTAL;
});
