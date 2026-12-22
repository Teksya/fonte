// The administrator manages the accounts without any email: creation, password, confirmed address, two-factor, suspension.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { hashPassword, verifyPassword } from '@navette-js/panels';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import panel from '../src/panels/app.ts';
import { UserResource } from '../src/app/resources/UserResource.ts';
import { FonteEmailVerification } from '../src/auth.ts';
import { FonteRegister } from '../src/register.ts';
import { hasTwoFactor, setSuspended, suggestPassword } from '../src/adminAccounts.ts';
import { createToken, findToken } from '../src/tokens.ts';
import { ensureCatalog } from '../src/accounts.ts';
import { users } from '../src/users.ts';

const pages = UserResource.getPages();
const verified = '2026-01-01 00:00:00';
let admin: number;
const asAdmin = () => actingAs({ id: admin, name: 'Admin', email: 'admin@manage.test' } as any);
const row = (id: number) => db('users').where('id', id).first();

async function account(name: string, extra: Record<string, unknown> = {}): Promise<number> {
    const [id] = await db('users').insert({ name, email: `${name.toLowerCase()}@manage.test`, password: await hashPassword('ancien-mot'), email_verified_at: verified, role: 'user', ...extra });
    return id;
}

before(async () => {
    await migrate();
    setCurrentPanel(panel);
    admin = await account('Admin', { role: 'admin' });
    asAdmin();
});
after(() => db.destroy());

test('an administrator creates an account that works at once', async () => {
    await livewire(pages.create).assertOk()
        .fillForm({ name: 'Zoé', email: 'zoe@manage.test', role: 'user', password: 'mot-de-zoe', verified: true, ai_allowed: true })
        .call('create').assertHasNoFormErrors();
    const zoe = await db('users').where('email', 'zoe@manage.test').first();
    assert.ok(zoe.email_verified_at);
    assert.equal(Boolean(zoe.ai_allowed), true);
    assert.equal(zoe.role, 'user');
    assert.notEqual(zoe.password, 'mot-de-zoe', 'never kept in clear');
    assert.equal((await users.attempt('zoe@manage.test', 'mot-de-zoe'))?.id, zoe.id);
});

test('the suggested passwords are long enough and differ', () => {
    const list = Array.from({ length: 50 }, () => suggestPassword());
    assert.equal(new Set(list).size, 50);
    for (const password of list) assert.match(password, /^[a-km-np-z2-9]{4}(-[a-km-np-z2-9]{4}){2}$/);
});

test('a new password replaces the old one and signs the phones out', async () => {
    const id = await account('Pass');
    const token = await createToken(id);
    await livewire(pages.index).callTableAction('changePassword', id, { password: 'court', disconnect: true }).assertHasFormErrors(['password']);
    assert.ok(await users.attempt('pass@manage.test', 'ancien-mot'), 'too short: nothing changed');
    await livewire(pages.index).callTableAction('changePassword', id, { password: 'nouveau-mot', disconnect: true }).assertNotified('Mot de passe changé');
    assert.equal(await verifyPassword('nouveau-mot', (await row(id)).password), true);
    assert.equal(await users.attempt('pass@manage.test', 'ancien-mot'), null);
    assert.equal(await findToken(token), null);
});

test('one address, or several, are confirmed without the email', async () => {
    const [a, b, c] = [await account('Una', { email_verified_at: null }), await account('Duo', { email_verified_at: null }), await account('Tri')];
    assert.equal(await UserResource.getNavigationBadge(), '2');
    await livewire(pages.index).callTableAction('verifyEmail', a).assertNotified('Adresse confirmée');
    assert.ok((await row(a)).email_verified_at);
    await livewire(pages.index).callTableBulkAction('verifySelected', [b, c]).assertNotified('1 adresse confirmée');
    assert.ok((await row(b)).email_verified_at);
    assert.equal((await row(c)).email_verified_at, verified, 'already confirmed: left alone');
    assert.equal(await UserResource.getNavigationBadge(), null);
});

test('two-factor authentication is removed for someone locked out', async () => {
    const id = await account('Deux', { app_authentication_secret: 'x', app_authentication_recovery_codes: '["a"]', has_email_authentication: true });
    assert.equal(await hasTwoFactor(id), true);
    await livewire(pages.index).callTableAction('removeTwoFactor', id).assertNotified('Double authentification retirée');
    assert.equal(await hasTwoFactor(id), false);
    assert.equal((await row(id)).app_authentication_recovery_codes, null);
});

test('a suspended account loses its session, its phone and its sign-in, until it is reactivated', async () => {
    const id = await account('Pause');
    const token = await createToken(id);
    await livewire(pages.index).callTableAction('suspend', id).assertNotified('Compte suspendu');
    assert.equal(await users.find(id), null);
    assert.equal(await users.attempt('pause@manage.test', 'ancien-mot'), null);
    assert.equal(await findToken(token), null);
    await livewire(pages.index).callTableAction('reactivate', id).assertNotified('Compte réactivé');
    assert.equal((await users.find(id))?.id, id);
    assert.equal((await findToken(token))?.userId, id, 'the phone works again');
});

test('the last administrator cannot be suspended, demoted or deleted', async () => {
    await withUser(admin, async () => { await assert.rejects(setSuspended(admin, true), /ton propre compte/); });
    await assert.rejects(setSuspended(admin, true), /seul administrateur/);
    await livewire(pages.edit, { record: admin }).fillForm({ role: 'user' }).call('save').assertHasFormErrors(['role']);
    assert.equal((await row(admin)).role, 'admin');
    assert.equal(await UserResource.adapter.delete(admin), false);
    // A suspended administrator does not count as another one.
    const second = await account('Second', { role: 'admin', suspended_at: verified });
    await assert.rejects(setSuspended(admin, true), /seul administrateur/);
    await db('users').where('id', second).delete();
});

test('deleting an account from the page erases its data too', async () => {
    const id = await account('Parti');
    await ensureCatalog(id);
    assert.ok(await db('exercises').where('user_id', id).first('id'));
    await livewire(pages.index).callTableAction('delete', id);
    assert.equal(await row(id), undefined);
    assert.equal(await db('exercises').where('user_id', id).first('id'), undefined);
});

test('a plain user can do none of it', async () => {
    const id = await account('Curieux');
    const user = { id, name: 'Curieux', email: 'curieux@manage.test' };
    await livewire(pages.index, {}, { user }).assertForbidden();
    await livewire(pages.create, {}, { user }).assertForbidden();
    await livewire(pages.edit, { record: admin }, { user }).assertForbidden();
});

test('when the confirmation email fails, the account is signed in and the administrators are told', async (t) => {
    const send = t.mock.method(panel as any, 'sendMail', async () => { throw new Error('SMTP down'); });
    t.mock.method(console, 'error', () => {});
    await livewire(FonteRegister).fillForm({ name: 'Sans mail', email: 'nomail@manage.test', password: 'un-mot-de-passe', passwordConfirmation: 'un-mot-de-passe', age: true, terms: true, consent: true })
        .call('register').assertHasNoFormErrors();
    assert.equal(send.mock.callCount(), 1);
    const user = await db('users').where('email', 'nomail@manage.test').first();
    assert.equal(user.email_verified_at, null);
    const [notice] = await db('notifications').where('notifiable_id', admin).select('data');
    assert.match(notice.data, /nomail@manage\.test/);
    await livewire(FonteEmailVerification, {}, { user: { id: user.id, name: user.name, email: user.email } })
        .call('mountAction', 'resendNotification').assertNotified('L\'e-mail n\'est pas parti');
    asAdmin();
});

test('what the gym card page kept is erased by the migration', async () => {
    const { up } = await import('../src/migrations/0029_remove_gym_card.ts');
    await db('user_settings').insert([{ user_id: admin, key: 'fp_password', value: 'x' }, { user_id: admin, key: 'fp_tokens', value: 'x' }, { user_id: admin, key: 'protein_goal', value: '150' }]);
    await up(db as any);
    assert.deepEqual(await db('user_settings').where('user_id', admin).whereIn('key', ['fp_password', 'fp_tokens', 'protein_goal']).pluck('key'), ['protein_goal']);
});
