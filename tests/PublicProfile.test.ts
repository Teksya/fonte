// Public profile: private until switched on, a unique pseudo, only the parts the account picked, never private data.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings } from '../src/settings.ts';
import { avatarVisible, getPublicProfile, publicProfilePage, savePublicProfile, slugify, type PublicProfile } from '../src/publicProfile.ts';
import { deleteAccount } from '../src/erase.ts';
import { privacyPage } from '../src/legal.ts';

const verified = '2026-01-01 00:00:00';
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19).replace('T', ' ');
let ana: number;
let ben: number;

async function account(name: string, email: string): Promise<number> {
    const [id] = await db('users').insert({ name, email, password: '-', email_verified_at: verified, role: 'user', created_at: '2026-03-02 10:00:00' });
    await ensureCatalog(id);
    await loadSettings(id, true);
    return id;
}
const profile = (extra: Partial<PublicProfile>): PublicProfile => ({ enabled: true, slug: 'ana', name: 'Ana', bio: '', avatar: null, sections: ['stats', 'records'], ...extra });

before(async () => {
    await migrate();
    setCurrentPanel(panel);
    ana = await account('Ana Lopez', 'ana@profile.test');
    ben = await account('Ben', 'ben@profile.test');
    // One workout of Ana yesterday: 3 sets of bench press, the last one her best.
    const bench = await db('exercises').where({ user_id: ana }).where('name', 'like', '%couché%').first('id');
    const [workout] = await db('workouts').insert({ user_id: ana, name: 'Push', started_at: at(1), ended_at: at(1 - 1 / 24) });
    for (const [n, weight] of [[1, 60], [2, 70], [3, 80]]) {
        await db('workout_sets').insert({ user_id: ana, workout_id: workout, exercise_id: bench.id, set_number: n, weight, reps: 5, e1rm: weight * (1 + 5 / 30), is_warmup: false, done_at: at(1) });
    }
});
after(() => db.destroy());

test('a pseudo comes from the name', () => {
    assert.equal(slugify('Élodie Martin'), 'elodie-martin');
    assert.equal(slugify('  --Jo__2026!! '), 'jo-2026');
});

test('the page does not exist until the profile is public', async () => {
    assert.equal(await publicProfilePage('ana'), null, 'no profile yet');
    await savePublicProfile(ana, profile({ enabled: false }));
    assert.equal(await publicProfilePage('ana'), null, 'saved but private');
    assert.equal((await getPublicProfile(ana)).enabled, false);
});

test('a pseudo is unique and well formed', async () => {
    await savePublicProfile(ana, profile({}));
    await assert.rejects(savePublicProfile(ben, profile({ slug: 'ana', name: 'Ben' })), /déjà pris/);
    await assert.rejects(savePublicProfile(ben, profile({ slug: 'A b' })), /minuscules/);
    await assert.rejects(savePublicProfile(ben, profile({ slug: 'ab' })), /3 à 30/);
    await savePublicProfile(ben, profile({ slug: 'ben-42', name: 'Ben' }));
});

test('the public page shows only the parts picked, and nothing private', async () => {
    await savePublicProfile(ana, profile({ bio: 'Objectif <100 kg>', sections: ['stats', 'records'] }));
    const page = (await publicProfilePage('ANA'))!;
    assert.ok(page, 'pseudos are not case sensitive');
    assert.match(page, /<h1>Ana<\/h1>/);
    assert.match(page, /@ana/);
    assert.match(page, /Objectif &lt;100 kg&gt;/, 'the bio is escaped');
    assert.match(page, /Meilleures charges/);
    assert.match(page, /80 kg × 5/);
    assert.match(page, /Séances/);
    assert.match(page, /Créer mon profil/);
    assert.match(page, /noindex/);
    assert.doesNotMatch(page, /ana@profile\.test/);
    assert.doesNotMatch(page, /Dernières séances/);
    assert.doesNotMatch(page, /muscle-map\.js/);

    await savePublicProfile(ana, profile({ sections: ['muscles', 'recent', 'since'] }));
    const other = (await publicProfilePage('ana'))!;
    assert.match(other, /muscle-map\.js/);
    assert.match(other, /"pectoraux"/);
    assert.match(other, /Dernières séances/);
    assert.match(other, /Push/);
    assert.match(other, /depuis mars 2026/);
    assert.doesNotMatch(other, /Meilleures charges/);
});

test('a profile photo is served only while the profile is public', async () => {
    await savePublicProfile(ana, profile({ avatar: 'u1/photo.png' }));
    assert.equal(await avatarVisible('/u1/photo.png'), true);
    assert.equal(await avatarVisible('/u1/other.png'), false);
    await savePublicProfile(ana, profile({ enabled: false, avatar: 'u1/photo.png' }));
    assert.equal(await withUser(ben, () => avatarVisible('/u1/photo.png')), false, 'private: not for others');
    assert.equal(await withUser(ana, () => avatarVisible('/u1/photo.png')), true, 'private: still for its owner');
});

test('the settings page opens with a pseudo ready, and the privacy policy mentions the profile', async () => {
    const { ProfilPublic } = await import('../src/app/pages/ProfilPublic.ts');
    const id = await account('Chloé Durand', 'chloe@profile.test');
    actingAs({ id, name: 'Chloé Durand', email: 'chloe@profile.test' });
    await withUser(id, async () => {
        await livewire(ProfilPublic).assertOk().assertSee('Rendre mon profil public').assertSee('Ton profil est privé').assertSet('data.slug', 'chloe-durand');
    });
    assert.match(privacyPage(), /profil public/);
});

test('deleting the account removes the profile', async () => {
    await deleteAccount(ben);
    assert.equal(await publicProfilePage('ben-42'), null);
    assert.equal(await db('user_settings').where('user_id', ben).count({ n: '*' }).first().then((row: any) => Number(row.n)), 0);
});
