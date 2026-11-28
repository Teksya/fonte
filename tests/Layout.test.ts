// Dashboard customization: each account chooses its figures, its blocks, their order, their width and their place.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { defaultLayout, getLayout, isEditing, normalizeLayout, placeOf, resetLayout, saveLayout, setEditing } from '../src/layout.ts';
import { loadSettings } from '../src/settings.ts';
import { skipOnboarding } from '../src/profile.ts';
import { Dashboard } from '../src/app/pages/Dashboard.ts';
import { DashboardEditor } from '../src/app/widgets/DashboardEditor.ts';
import { VueCalendrier, VueMuscles } from '../src/app/pages/Vues.ts';
import { WeekStats } from '../src/app/widgets/WeekStats.ts';
import { MuscleMap } from '../src/app/widgets/MuscleMap.ts';
import { RecordsTable, RecordsTableHalf } from '../src/app/widgets/RecordsTable.ts';
import { WorkoutCalendar } from '../src/app/widgets/WorkoutCalendar.ts';

let user: number;
let other: number;
const as = <T>(fn: () => Promise<T>): Promise<T> => withUser(user, fn);
const widgets = () => (new Dashboard() as any).getWidgets() as unknown[];

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Mise En Page', email: 'layout@muscu.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    [other] = await db('users').insert({ name: 'Autre', email: 'layout2@muscu.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    for (const id of [user, other]) { await ensureCatalog(id); await loadSettings(id); }
    await as(() => skipOnboarding());
    setCurrentPanel(panel);
    actingAs({ id: user, name: 'Mise En Page', email: 'layout@muscu.test' });
});
after(() => db.destroy());

test('a saved layout is cleaned: unknown keys dropped, duplicates removed, missing blocks added back', () => {
    const layout = normalizeLayout({
        stats: ['poids', 'nope', 'poids', 'seances'],
        blocks: [{ key: 'calendar', place: 'page', width: 'zzz' }, { key: 'calendar', place: 'hidden' }, { key: 'hack', place: 'page' }],
    });
    assert.deepEqual(layout.stats, ['poids', 'seances']);
    assert.deepEqual(layout.blocks[0], { key: 'calendar', place: 'page', width: 'full' });
    assert.deepEqual(layout.blocks.map((block) => block.key).sort(), defaultLayout().blocks.map((block) => block.key).sort());
});

test('by default the dashboard shows the figures, then the blocks in their original order', async () => {
    await as(async () => {
        assert.deepEqual(widgets(), [WeekStats, MuscleMap, (await import('../src/app/widgets/ProgressChart.ts')).ProgressChart, WorkoutCalendar, RecordsTableHalf, (await import('../src/app/widgets/StalledTable.ts')).StalledTableHalf]);
        assert.equal(await VueMuscles.canAccess({ id: user }), false);
    });
});

test('blocks can be reordered, resized, hidden or moved to a page of their own, per account', async () => {
    await as(async () => {
        await saveLayout({
            stats: ['poids', 'proteines', 'duree'],
            blocks: [
                { key: 'records', place: 'dashboard', width: 'full' },
                { key: 'calendar', place: 'page', width: 'full' },
                { key: 'muscles', place: 'page', width: 'full' },
                { key: 'progress', place: 'hidden', width: 'full' },
                { key: 'stalled', place: 'hidden', width: 'half' },
            ],
        });
        assert.deepEqual(getLayout().stats, ['poids', 'proteines', 'duree']);
        assert.deepEqual(widgets(), [WeekStats, RecordsTable]);
        assert.equal(await VueMuscles.canAccess({ id: user }), true);
        assert.equal(await VueCalendrier.canAccess({ id: user }), true);
        await livewire(Dashboard).assertSuccessful();
        await livewire(WeekStats).assertSuccessful().assertSee('Poids du corps').assertSee('Temps d').assertDontSee('Volume');
        await livewire(VueCalendrier).assertSuccessful();
    });
    // The other account keeps the original layout and has no extra page.
    assert.equal(placeOf('calendar', other), 'dashboard');
    assert.equal(await VueCalendrier.canAccess({ id: other }), false);
});

test('no figure chosen: the top row disappears', async () => {
    await as(async () => {
        await saveLayout({ stats: [], blocks: getLayout().blocks });
        assert.equal(widgets().includes(WeekStats), false);
    });
});

test('edit mode: the editor and the bar of each block change the layout right on the dashboard', async () => {
    await as(async () => {
        await resetLayout();
        // Outside edit mode, no bar and no editor.
        assert.equal(widgets().includes(DashboardEditor), false);
        await livewire(WorkoutCalendar).assertSuccessful().assertDontSee('Page à part');

        await livewire(Dashboard).callAction('customize');
        assert.equal(isEditing(), true);
        assert.equal(widgets()[0], DashboardEditor);

        // The bar of a block: move, resize, page of its own.
        await livewire(WorkoutCalendar).assertSee('Calendrier des séances').assertSee('Page à part').call('layoutMove', 'up').assertDispatched('layout-changed');
        assert.deepEqual(getLayout().blocks.slice(0, 3).map((block) => block.key), ['muscles', 'calendar', 'progress']);
        await livewire(WorkoutCalendar).call('layoutWidth', 'half');
        assert.equal(getLayout().blocks.find((block) => block.key === 'calendar')!.width, 'half');
        await livewire(MuscleMap).call('layoutPlace', 'page');
        assert.equal(placeOf('muscles'), 'page');
        assert.equal(await VueMuscles.canAccess({ id: user }), true);
        await livewire(WorkoutCalendar).call('layoutPlace', 'nowhere');
        assert.equal(placeOf('calendar'), 'dashboard');

        // The editor: figures of the top row, and blocks that left the dashboard.
        await livewire(DashboardEditor).assertSee('Chiffres du haut').assertSee('Remettre ici')
            .call('statRemove', 'series').call('statAdd', 'poids').call('statMove', 'poids', 'left').call('bringBack', 'muscles');
        assert.deepEqual(getLayout().stats, ['seances', 'volume', 'poids', 'regularite']);
        assert.equal(placeOf('muscles'), 'dashboard');
        assert.equal(getLayout().blocks.at(-1)!.key, 'muscles');

        await livewire(DashboardEditor).call('restore');
        assert.deepEqual(getLayout(), defaultLayout());
        await livewire(DashboardEditor).call('finish').assertDispatched('layout-changed');
        assert.equal(isEditing(), false);
        setEditing(false);
    });
});
