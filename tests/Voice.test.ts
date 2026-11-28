import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpokenSet } from '../src/voice.ts';

test('spoken sets are understood', () => {
    assert.deepEqual(parseSpokenSet('80 kilos, 8 reps, effort 8'), { weight: 80, reps: 8, rpe: 8 });
    assert.deepEqual(parseSpokenSet('62,5 kg 10 fois'), { weight: 62.5, reps: 10, rpe: null });
    assert.deepEqual(parseSpokenSet('quatre-vingt-cinq kilos huit répétitions effort neuf et demi'), { weight: 85, reps: 8, rpe: 9.5 });
    assert.deepEqual(parseSpokenSet('soixante-douze kilos et demi, dix reps'), { weight: 72.5, reps: 10, rpe: null });
    assert.deepEqual(parseSpokenSet('100 x 5'), { weight: 100, reps: 5, rpe: null });
    assert.deepEqual(parseSpokenSet('40 12'), { weight: 40, reps: 12, rpe: null });
    assert.deepEqual(parseSpokenSet('45 secondes'), { weight: null, reps: 45, rpe: null });
    assert.deepEqual(parseSpokenSet('12 reps à 20 kilos RPE 7'), { weight: 20, reps: 12, rpe: 7 });
});

test('the weekly review is due from Sunday 18:00, Paris time', async () => {
    const { dueWeekStart } = await import('../src/weekly.ts');
    assert.equal(dueWeekStart(new Date('2026-11-29T16:59:00Z')), '2026-11-16'); // Sunday 17:59 in Paris: last week
    assert.equal(dueWeekStart(new Date('2026-11-29T17:01:00Z')), '2026-11-23'); // Sunday 18:01: this week
    assert.equal(dueWeekStart(new Date('2026-11-25T10:00:00Z')), '2026-11-16'); // Wednesday: last week
});
