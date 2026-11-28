// Onboarding of a new account: profile, schedule, protein goal, coach profile and first program.
import './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate, mine } from '../src/database.ts';
import { withUser } from '../src/context.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { completeOnboarding, getProfile, needsOnboarding, recommendProgram } from '../src/profile.ts';
import { proteinGoal } from '../src/protein.ts';
import { getSchedule, loadSettings } from '../src/settings.ts';
import { Bienvenue } from '../src/app/pages/Bienvenue.ts';
import { Dashboard } from '../src/app/pages/Dashboard.ts';

let user: number;
const as = <T>(fn: () => Promise<T>): Promise<T> => withUser(user, fn);

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Nouveau Compte', email: 'new@onboarding.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user', ai_allowed: true });
    await ensureCatalog(user);
    await loadSettings(user);
    setCurrentPanel(panel);
    actingAs({ id: user, name: 'Nouveau Compte', email: 'new@onboarding.test' });
});
after(() => db.destroy());

test('the suggested program follows the level, the equipment, the goal and the days', () => {
    assert.equal(recommendProgram({ level: 'debutant', access: 'salle', days: 3 }), 'full_body_debutant');
    assert.equal(recommendProgram({ level: 'avance', access: 'corps', days: 5 }), 'full_body_maison');
    assert.equal(recommendProgram({ level: 'intermediaire', access: 'salle', goal: 'muscle', days: 4 }), 'haut_bas');
    assert.equal(recommendProgram({ level: 'intermediaire', access: 'salle', goal: 'force', days: 3 }), 'force_5x5');
    assert.equal(recommendProgram({ level: 'avance', access: 'salle', goal: 'muscle', days: 6 }), 'ppl');
});

test('a new account is sent to the onboarding, which opens prefilled with the first name', async () => {
    await as(async () => {
        assert.equal(await needsOnboarding(), true);
        await livewire(Dashboard).assertRedirect('/app/bienvenue');
        await livewire(Bienvenue).assertSuccessful().assertSee('Prénom');
    });
});

test('finishing the onboarding sets up the whole account', async () => {
    await as(async () => {
        await livewire(Bienvenue)
            .fillForm({ first_name: 'Léa', sex: 'femme', birth_year: 1996, height_cm: 168, weight_kg: 62, goal: 'perte', level: 'debutant', access: 'salle', days: ['mo', 'we', 'fr'], time: '18:30', duration: 60, program: 'full_body_debutant', ai_enabled: false })
            .call('finish')
            .assertRedirect('/app/seance');
        assert.equal(await needsOnboarding(), false);
        const profile = await getProfile();
        assert.deepEqual([profile!.first_name, profile!.sex, profile!.birth_year, profile!.height_cm, profile!.goal], ['Léa', 'femme', 1996, 168, 'perte']);
        assert.equal((await db('users').where('id', user).first('name')).name, 'Léa');
        assert.equal((await mine('body_metrics').first()).weight_kg, 62);
        assert.deepEqual([getSchedule().days, getSchedule().time, getSchedule().duration], [['mo', 'we', 'fr'], '18:30', 60]);
        // 2 g of protein per kg when losing fat, rounded to 5 g, computed and not saved: it follows the weight.
        assert.deepEqual(await proteinGoal(), { grams: 125, custom: false });
        await mine('body_metrics').insert({ date: '2099-01-01', weight_kg: 58, created_at: '2026-01-01 00:00:00', updated_at: '2026-01-01 00:00:00' });
        assert.deepEqual(await proteinGoal(), { grams: 115, custom: false });
        await mine('body_metrics').where('date', '2099-01-01').delete();
        assert.deepEqual(await mine('routines').orderBy('sort').pluck('name'), ['Full body A', 'Full body B']);
        const facts = Object.fromEntries((await mine('coach_profile')).map((row: any) => [row.key, row.value]));
        assert.equal(facts.objectif, 'Perdre du gras');
        assert.equal(facts.sexe, 'Femme');
        assert.match(facts['jours disponibles'], /Lundi/i);
        await livewire(Dashboard).assertSuccessful();
    });
});

test('the onboarding refuses to finish without a first name or a goal', async () => {
    await as(async () => {
        await livewire(Bienvenue).fillForm({ first_name: '', goal: null }).call('finish').assertHasFormErrors(['first_name', 'goal']);
        await assert.rejects(() => completeOnboarding({ first_name: '  ' }), /prénom/);
    });
});

test('with the AI on, the coach step sets its tone, priorities and notes; with the AI off, nothing of it is kept', async () => {
    await as(async () => {
        const base = { first_name: 'Léa', goal: 'muscle', level: 'intermediaire', access: 'salle', days: ['mo', 'th'], program: 'aucun' };
        await livewire(Bienvenue).assertSee('Coach IA')
            .fillForm({ ...base, ai_enabled: true, coach_tone: 'pedagogue', coach_focus: ['pectoraux', 'dos'], coach_notes: 'Pas de squat barre', coach_start: 'programme' })
            .call('finish')
            .assertRedirect('/app/seance');
        const facts = async () => Object.fromEntries((await mine('coach_profile')).map((row: any) => [row.key, row.value]));
        let known = await facts();
        assert.match(known['ton souhaité'], /^Pédagogue/);
        assert.equal(known['muscles prioritaires'], 'Pectoraux, Dos');
        assert.equal(known['préférences'], 'Pas de squat barre');

        // Without a tone, the AI step is incomplete.
        await livewire(Bienvenue).fillForm({ ...base, ai_enabled: true, coach_tone: null }).call('finish').assertHasFormErrors(['coach_tone']);

        // AI switched off: the coach fields are not asked, and the previous coach set-up is left as it was.
        await livewire(Bienvenue).fillForm({ ...base, ai_enabled: false, coach_tone: null }).call('finish').assertRedirect('/app/seance');
        known = await facts();
        assert.match(known['ton souhaité'], /^Pédagogue/);
    });
});

test('a new account has no AI until an administrator allows it, and is told so', async () => {
    const { Reglages } = await import('../src/app/pages/Reglages.ts');
    const { coachEnabled } = await import('../src/coach.ts');
    const { isAiAllowed } = await import('../src/settings.ts');
    process.env.COACH_API_KEY = 'test-key';
    const [fresh] = await db('users').insert({ name: 'Inscrit', email: 'signup@onboarding.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    await ensureCatalog(fresh);
    await loadSettings(fresh);
    actingAs({ id: fresh, name: 'Inscrit', email: 'signup@onboarding.test' });
    try {
        await withUser(fresh, async () => {
            assert.equal(isAiAllowed(), false);
            assert.equal(coachEnabled(), false);
            await livewire(Reglages).assertOk().assertSee('Pas encore ouvert pour ton compte').assertDontSee('Activer les fonctions IA');
            await livewire(Bienvenue).assertOk().assertSee('ouvre sur demande');
            // The administrator allows it: read again at the next request, without a restart.
            await db('users').where('id', fresh).update({ ai_allowed: true });
            await loadSettings(fresh);
            assert.equal(coachEnabled(), true);
            await livewire(Reglages).assertOk().assertSee('Activer les fonctions IA');
        });
    } finally {
        actingAs({ id: user, name: 'Nouveau Compte', email: 'new@onboarding.test' });
        delete process.env.COACH_API_KEY;
    }
});

test('a made-to-measure program asked at the end is not waited for: the chat sends it when it opens', async () => {
    const { takeFirstAsk } = await import('../src/coach.ts');
    process.env.COACH_API_KEY = 'test-key';
    try {
        await as(async () => {
            const base = { first_name: 'Sam', goal: 'muscle', level: 'debutant', access: 'salle', days: ['mo', 'we', 'fr'], time: '18:00', duration: 60, program: 'aucun' };
            await livewire(Bienvenue).fillForm({ ...base, ai_enabled: true, coach_tone: 'pedagogue', coach_start: 'sur_mesure' }).call('finish').assertRedirect('/app/coach');
            assert.match(String(await takeFirstAsk()), /programme sur mesure/);
            assert.equal(await takeFirstAsk(), null, 'sent once');
        });
    } finally { delete process.env.COACH_API_KEY; }
});
