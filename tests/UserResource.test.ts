// Tests of the users resource, without a browser: run them with `npm test`.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import panel from '../src/panels/app.ts';
import { UserResource } from '../src/app/resources/UserResource.ts';

const pages = UserResource.getPages();
let adminId: number;

before(async () => {
    await migrate();
    [adminId] = await db('users').insert({ name: 'Ada Admin', email: 'ada@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'admin' });
    // Pages are mounted in this panel, as this user.
    setCurrentPanel(panel);
    actingAs({ id: adminId, name: 'Ada Admin', email: 'ada@example.test', role: 'admin' } as any);
});
after(() => db.destroy());

test('the users list shows the users, and searches them', async () => {
    const [grace] = await db('users').insert({ name: 'Grace', email: 'grace@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00' });
    await livewire(pages.index)
        .assertOk()
        .assertCanSeeTableRecords([adminId, grace])
        .searchTable('Grace')
        .assertCanSeeTableRecords([grace])
        .assertCanNotSeeTableRecords([adminId])
        // The resource's policy forbids creating users here.
        .assertActionHidden('create');
});

test('a user\'s role can be changed', async () => {
    const [linus] = await db('users').insert({ name: 'Linus', email: 'linus@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00' });
    await livewire(pages.edit, { record: linus })
        .assertSchemaStateSet({ name: 'Linus', role: 'user' })
        .fillForm({ role: 'admin' })
        .call('save')
        .assertHasNoFormErrors()
        .assertNotified();
    assert.equal((await db('users').where('id', linus).first()).role, 'admin');
});

test('another user\'s email address is refused', async () => {
    const [margaret] = await db('users').insert({ name: 'Margaret', email: 'margaret@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00' });
    await livewire(pages.edit, { record: margaret })
        .fillForm({ email: 'ada@example.test' })
        .call('save')
        .assertHasFormErrors({ email: 'unique' })
        .assertNotNotified();
});

test('only admins can manage the accounts', async () => {
    const [reader] = await db('users').insert({ name: 'Reader', email: 'reader@example.test', password: '-', email_verified_at: '2026-01-01 00:00:00' });
    await livewire(pages.index, {}, { user: { id: reader, name: 'Reader', email: 'reader@example.test' } }).assertForbidden();
});
