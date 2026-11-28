// Accounts: asking for the AI, registration with consent, deleting an account and all its data, public legal pages.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings } from '../src/settings.ts';
import { requestAiAccess, setAiAccess } from '../src/aiAccess.ts';
import { deleteAccount, deletionBlocker, USER_TABLES } from '../src/erase.ts';
import { FonteRegister } from '../src/register.ts';
import { validateSchema } from '@navette-js/forms';
import { legalPage, privacyPage, termsPage } from '../src/legal.ts';

const verified = '2026-01-01 00:00:00';
let admin: number;

async function account(name: string, email: string, extra: Record<string, unknown> = {}): Promise<number> {
    const [id] = await db('users').insert({ name, email, password: '-', email_verified_at: verified, role: 'user', ...extra });
    await ensureCatalog(id);
    await loadSettings(id, true);
    return id;
}
const notificationsOf = (userId: number) => db('notifications').where('notifiable_id', userId).select('data');

before(async () => {
    await migrate();
    setCurrentPanel(panel);
    [admin] = await db('users').insert({ name: 'Admin', email: 'admin@account.test', password: '-', email_verified_at: verified, role: 'admin' });
});
after(() => db.destroy());

test('an account without the AI asks for it once, the administrators get a notification, and the account one when allowed', async () => {
    const id = await account('Demandeur', 'ask@account.test');
    await withUser(id, async () => {
        assert.equal(await requestAiAccess(), true);
        assert.equal(await requestAiAccess(), false, 'a second request changes nothing');
    });
    assert.ok((await db('users').where('id', id).first('ai_requested_at')).ai_requested_at);
    const sent = await notificationsOf(admin);
    assert.equal(sent.length, 1);
    assert.match(sent[0].data, /Demandeur \(ask@account\.test\)/);

    await setAiAccess(id, true);
    const user = await db('users').where('id', id).first('ai_allowed', 'ai_requested_at');
    assert.equal(Boolean(user.ai_allowed), true);
    assert.equal(user.ai_requested_at, null, 'the request is closed');
    assert.match((await notificationsOf(id))[0].data, /Coach IA activé/);
    // Allowed already: nothing to ask.
    await withUser(id, async () => { assert.equal(await requestAiAccess(), false); });
});

test('Réglages shows the request button, then the request as sent', async () => {
    const { Reglages } = await import('../src/app/pages/Reglages.ts');
    const id = await account('Réglages', 'settings@account.test');
    actingAs({ id, name: 'Réglages', email: 'settings@account.test' });
    await withUser(id, async () => {
        await livewire(Reglages).assertOk().assertSee('Demander l\'accès').assertSee('Supprimer mon compte');
        await requestAiAccess();
        await livewire(Reglages).assertOk().assertSee('Demande envoyée').assertDontSee('Demander l\'accès');
    });
});

test('registration needs the consent, which is dated', async () => {
    // Each box is required (registration attempts are limited per address: the form is validated directly).
    for (const missing of ['age', 'terms', 'consent']) {
        const tester = livewire(FonteRegister).fillForm({ name: 'Sans case', email: `no-${missing}@account.test`, password: 'un-mot-de-passe', passwordConfirmation: 'un-mot-de-passe', age: true, terms: true, consent: true, [missing]: false });
        await tester;
        const errors = await validateSchema((tester.instance() as any).getSchema('form'));
        assert.deepEqual(Object.keys(errors), [`data.${missing}`], missing);
    }
    await livewire(FonteRegister).fillForm({ name: 'Nouveau', email: 'new@account.test', password: 'un-mot-de-passe', passwordConfirmation: 'un-mot-de-passe', age: true, terms: true, consent: false })
        .call('register').assertHasFormErrors(['consent']);
    assert.equal(await db('users').where('email', 'new@account.test').first('id'), undefined);
    await livewire(FonteRegister).fillForm({ name: 'Nouveau', email: 'new@account.test', password: 'un-mot-de-passe', passwordConfirmation: 'un-mot-de-passe', age: true, terms: true, consent: true })
        .call('register').assertHasNoFormErrors();
    const user = await db('users').where('email', 'new@account.test').first('consented_at', 'ai_allowed', 'email_verified_at');
    assert.ok(user.consented_at);
    assert.equal(Boolean(user.ai_allowed), false, 'no AI until allowed');
    assert.equal(user.email_verified_at, null, 'the address is still to verify');
});

test('deleting an account erases every row of it, and nothing of the others', async () => {
    const tables: string[] = (await db.raw("select name from sqlite_master where type = 'table'")).map((row: any) => row.name);
    for (const table of tables) {
        const columns: any[] = await db.raw(`pragma table_info(${table})`);
        if (columns.some((column) => column.name === 'user_id')) assert.ok((USER_TABLES as readonly string[]).includes(table), `${table} is not erased`);
    }
    const gone = await account('Partant', 'leave@account.test');
    const kept = await account('Reste', 'stay@account.test');
    for (const id of [gone, kept]) {
        await db('workouts').insert({ user_id: id, name: 'Séance', started_at: verified, ended_at: verified, created_at: verified, updated_at: verified });
        await db('body_metrics').insert({ user_id: id, date: '2026-01-01', weight_kg: 80 });
    }
    await setAiAccess(gone, true);
    await deleteAccount(gone);
    assert.equal(await db('users').where('id', gone).first('id'), undefined);
    for (const table of USER_TABLES) assert.equal((await db(table).where('user_id', gone)).length, 0, table);
    assert.equal((await notificationsOf(gone)).length, 0);
    assert.ok((await db('workouts').where('user_id', kept)).length > 0, 'the other account keeps its data');
    assert.ok((await db('exercises').where('user_id', kept)).length > 0);
});

test('the last administrator cannot delete their account', async () => {
    assert.match(String(await deletionBlocker(admin)), /seul administrateur/);
    await assert.rejects(deleteAccount(admin));
    const [second] = await db('users').insert({ name: 'Admin 2', email: 'admin2@account.test', password: '-', email_verified_at: verified, role: 'admin' });
    assert.equal(await deletionBlocker(admin), null);
    await db('users').where('id', second).delete();
});

test('the privacy policy and legal notice are public, with the publisher from .env or « à compléter »', () => {
    delete process.env.LEGAL_NAME;
    assert.match(privacyPage(), /à compléter/);
    assert.match(privacyPage(), /Anthropic/);
    assert.match(termsPage(), /dispositif médical/);
    assert.match(privacyPage(), /article 9/);
    process.env.LEGAL_NAME = 'Jean <Test>';
    assert.match(legalPage(), /Jean &lt;Test&gt;/);
    delete process.env.LEGAL_NAME;
});

test('the sign-in pages draw one of the photos at random, credited, and only on the sign-in pages', async () => {
    const { authAside, AUTH_PHOTOS } = await import('../src/auth.ts');
    const { Login, Dashboard } = await import('@navette-js/panels') as any;
    const { existsSync } = await import('node:fs');
    for (const photo of AUTH_PHOTOS) assert.ok(existsSync(`public/images/auth/${photo.file}`), photo.file);
    const first = authAside({ scopes: [Login] }, () => 0)!;
    const last = authAside({ scopes: [Login] }, () => 0.99)!;
    assert.match(first, /\/images\/auth\/1\.jpg/);
    assert.match(last, new RegExp(`/images/auth/${AUTH_PHOTOS.length}\.jpg`));
    assert.match(first, /Pexels/);
    // Every photo is offered to the browser, which draws one (never the same twice in a row).
    for (const photo of AUTH_PHOTOS) assert.ok(first.includes(`/images/auth/${photo.file}`), photo.file);
    assert.match(first, /fonte:auth-photo/);
    assert.equal(authAside({ scopes: [Dashboard] }), null);
});

test('the password reset page answers in French, whether or not the account exists', async () => {
    const { RequestPasswordReset } = await import('@navette-js/panels');
    await livewire(RequestPasswordReset).fillForm({ email: 'nobody@account.test' }).call('request')
        .assertNotified('Lien envoyé, si ce compte existe');
    const { frenchNotificationText } = await import('../src/notificationsFr.ts');
    assert.equal(frenchNotificationText('Your password has been reset.'), 'Ton mot de passe a été changé');
    assert.equal(frenchNotificationText('Please try again in 42 seconds.'), 'Réessaie dans 42 secondes.');
    assert.equal(frenchNotificationText('Séance enregistrée'), 'Séance enregistrée', 'the app\'s own texts are left alone');
});
