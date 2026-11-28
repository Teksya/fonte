// History export/import, personal backups and ready-made programs, each in its own account.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate, mine } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { finishWorkout, logSet, startWorkout } from '../src/session.ts';
import { exportHistoryCsv, importHistoryCsv, parseCsv } from '../src/history.ts';
import { exportBackup, parseBackup, restoreBackup } from '../src/backup.ts';
import { installProgram } from '../src/programs.ts';
import { Donnees } from '../src/app/pages/Donnees.ts';

let a: number, b: number;
const as = <T>(user: number, fn: () => Promise<T>): Promise<T> => withUser(user, fn);

before(async () => {
    await migrate();
    [a] = await db('users').insert({ name: 'A', email: 'a@data.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    [b] = await db('users').insert({ name: 'B', email: 'b@data.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(a);
    await ensureCatalog(b);
    setCurrentPanel(panel);
});
after(() => db.destroy());

test('the CSV parser reads quotes, semicolons and the BOM', () => {
    assert.deepEqual(parseCsv('﻿a;b\r\n"x;1";"say ""hi"""\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
});

test('an exported history is imported again in another account, once', async () => {
    const csv = await as(a, async () => {
        const id = await startWorkout(null);
        const bench = (await mine('exercises').where('name', 'Développé couché').first()).id;
        const { addExercise } = await import('../src/session.ts');
        await addExercise(id, bench);
        await logSet(id, { client_id: 'data-1', order: 0, set_number: 1, weight: 80, reps: 8, rpe: 8 });
        await logSet(id, { client_id: 'data-2', order: 0, set_number: 2, weight: 80, reps: 7, rpe: 9 });
        await finishWorkout(id, null);
        return exportHistoryCsv();
    });
    assert.match(csv, /Développé couché,1,80,8,8/);
    const first = await as(b, () => importHistoryCsv(csv));
    assert.deepEqual([first.format, first.workouts, first.sets, first.exercises.length], ['muscu', 1, 2, 0]);
    const again = await as(b, () => importHistoryCsv(csv));
    assert.deepEqual([again.workouts, again.skipped], [0, 1]);
    assert.equal((await as(b, () => mine('workout_sets'))).length, 2);
});

test('a Strong export is recognized, in pounds, with new exercises', async () => {
    const strong = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
        + '2026-03-02 18:00:00,Jambes,1h 5m,Squat,1,225,5,,0,,,8\n'
        + '2026-03-02 18:00:00,Jambes,1h 5m,Hack Squat (Machine),1,180,10,,0,,,\n';
    const r = await as(b, () => importHistoryCsv(strong, 'auto', true));
    assert.deepEqual([r.format, r.workouts, r.sets, r.exercises], ['strong', 1, 2, ['Hack Squat (Machine)']]);
    const squat = await as(b, () => mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id').where('exercises.name', 'Squat').first('workout_sets.weight'));
    assert.equal(squat.weight, 102);
    const hack = await as(b, () => mine('exercises').where('name', 'Hack Squat (Machine)').first());
    assert.equal(hack.muscle, 'quadriceps');
});

test('a backup restores the whole account, with new ids', async () => {
    const backup = await as(a, async () => parseBackup(JSON.stringify(await exportBackup())));
    const r = await as(b, () => restoreBackup(backup));
    assert.equal(r.workouts, 1);
    const sets = await as(b, () => mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id').select('exercises.name', 'workout_sets.reps'));
    assert.deepEqual(sets.map((s: any) => s.name), ['Développé couché', 'Développé couché']);
    assert.equal((await as(b, () => mine('exercises').where('name', 'Hack Squat (Machine)'))).length, 0);
    assert.equal((await as(a, () => mine('workout_sets'))).length, 2);
    assert.throws(() => parseBackup('{"hello":1}'), /pas une sauvegarde/);
});

test('a ready-made program replaces the rotation and archives the old one', async () => {
    await as(a, async () => {
        await mine('routines').insert({ name: 'Ancienne', sort: 1 });
        const r = await installProgram('haut_bas', true);
        assert.deepEqual(r.routines, ['Haut A', 'Bas A', 'Haut B', 'Bas B']);
        const active = await mine('routines').whereNull('archived_at').orderBy('sort').pluck('name');
        assert.deepEqual(active, ['Haut A', 'Bas A', 'Haut B', 'Bas B']);
        assert.equal((await mine('routine_exercises').join('routines', 'routines.id', 'routine_exercises.routine_id').where('routines.name', 'Bas A')).length, 5);
    });
});

test('the data page opens', async () => {
    actingAs({ id: a, name: 'A', email: 'a@data.test' });
    await as(a, async () => { await livewire(Donnees).assertSuccessful(); });
});

test('a cardio set keeps distance, minutes and heart rate, without estimated 1RM or lifted volume', async () => {
    const { addExercise } = await import('../src/session.ts');
    const { exerciseHistory, weekSummary } = await import('../src/stats.ts');
    await as(a, async () => {
        const before = (await weekSummary()).volume;
        const bike = (await mine('exercises').where('name', 'Vélo').first()).id;
        const id = await startWorkout(null);
        await addExercise(id, bike);
        await logSet(id, { client_id: 'cardio-1', order: 0, set_number: 1, weight: 12.5, reps: 30, heart_rate: 142 });
        await finishWorkout(id, null);
        const [day] = await exerciseHistory(bike);
        assert.deepEqual(day.sets.map((s) => [s.weight, s.reps, s.heart_rate]), [[12.5, 30, 142]]);
        assert.equal(day.e1rm, null);
        assert.equal((await weekSummary()).volume, before);
    });
});

test('the protein of the day adds up against the goal, and the last entry can be undone', async () => {
    const { addProtein, proteinToday, setProteinGoal, undoProtein } = await import('../src/protein.ts');
    await as(a, async () => {
        assert.equal((await proteinToday()).goal, 120);
        await setProteinGoal(150);
        await addProtein(30, 'Shaker');
        await addProtein(40);
        assert.deepEqual([(await proteinToday()).total, (await proteinToday()).goal], [70, 150]);
        await undoProtein();
        assert.equal((await proteinToday()).total, 30);
        await assert.rejects(() => addProtein(0));
    });
    assert.equal((await as(b, () => proteinToday())).total, 0);
});

test('the 1RM calculator and the measurements pages open', async () => {
    const { Calculateur } = await import('../src/app/pages/Calculateur.ts');
    const { BodyMetricResource } = await import('../src/app/resources/BodyMetricResource.ts');
    const { plates, repsAt } = await import('../src/gym.ts');
    assert.equal(plates(100), '25 + 15');
    assert.deepEqual([repsAt(100), repsAt(80), repsAt(50)], [1, 8, 30]);
    actingAs({ id: a, name: 'A', email: 'a@data.test' });
    await as(a, async () => {
        await livewire(Calculateur).assertSuccessful();
        await livewire(BodyMetricResource.getPages().index).assertSuccessful();
    });
});

test('progress photos are private files that only their owner can open, and are compared before / after', async () => {
    const { UploadedFile } = await import('@navette-js/panels/testing');
    const { BodyMetricResource } = await import('../src/app/resources/BodyMetricResource.ts');
    const { beforeAfter, ownsPhoto, photos } = await import('../src/photos.ts');
    actingAs({ id: a, name: 'A', email: 'a@data.test' });
    await as(a, async () => {
        for (const [date, weight] of [['2026-10-01', 80], ['2026-11-20', 78.5]] as const) {
            await livewire(BodyMetricResource.getPages().create)
                .fillForm({ date, weight_kg: weight, photo: UploadedFile.fake().image('photo.png', 300, 400) })
                .call('create')
                .assertHasNoFormErrors();
        }
        const pair = await beforeAfter();
        assert.deepEqual([pair!.before.weight_kg, pair!.after.weight_kg, pair!.count], [80, 78.5, 2]);
        assert.match(photos.url(pair!.after.photo)!, /^\/photos\/.+signature=/);
        assert.equal(await ownsPhoto(`/${pair!.after.photo}`), true);
        // Import and restore a backup made by this account: its own photos are kept.
        await restoreBackup(parseBackup(JSON.stringify(await exportBackup())));
        assert.equal((await beforeAfter())!.count, 2);
    });
    const key = (await as(a, () => beforeAfter()))!.after.photo;
    assert.equal(await as(b, () => ownsPhoto(`/${key}`)), false);
    // Another account cannot adopt the photo through a forged backup.
    const forged = await as(a, () => exportBackup());
    await as(b, () => restoreBackup(parseBackup(JSON.stringify(forged))));
    assert.equal(await as(b, () => ownsPhoto(`/${key}`)), false);
});
