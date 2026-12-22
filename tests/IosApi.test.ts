// The iPhone app over HTTP: sign-in (/ios/connexion), bearer tokens, the cookie path of the web API left as it was, the
// sync round trip, the AI routes' gates (never reaching the Claude API: refused before, or stopped by the quota), and the
// account pages (public profile, settings, my data, account deletion).
import './setup.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import { db, migrate } from '../src/database.ts';
import panel from '../src/panels/app.ts';
import { api } from '../src/api.ts';
import { iosApi, iosConnect } from '../src/ios.ts';
import { createToken, hashToken, userMiddleware } from '../src/tokens.ts';
import { avatars, avatarVisible, savePublicProfile } from '../src/publicProfile.ts';
import { userOfCalendarToken } from '../src/settings.ts';

delete process.env.COACH_API_KEY;
const app = express();
app.use(userMiddleware((req) => panel.user(req)));
app.use(iosConnect(panel));
app.use('/api/ios', iosApi);
app.use('/api', api);
app.use('/avatars', async (req, res, next) => { if (await avatarVisible(req.path)) next(); else res.status(404).send('Not found'); }, avatars.serve());
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let user: number, other: number;
let cookie = '';

const sessionCookie = (id: number, email: string) => {
    let value = '';
    panel.logIn({ cookie: (name: string, content: string) => { value = `${name}=${content}`; }, req: {} } as any, { id, name: 'Test', email }, false);
    return value;
};
const call = (path: string, init: { method?: string; token?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) => fetch(`${base}${path}`, {
    method: init.method ?? 'GET', redirect: 'manual',
    headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
});

before(async () => {
    await migrate();
    [user] = await db('users').insert({ name: 'Paul', email: 'paul@ios.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'user' });
    [other] = await db('users').insert({ name: 'Zoé', email: 'zoe@ios.test', password: '-', email_verified_at: null, role: 'user' });
    cookie = sessionCookie(user, 'paul@ios.test');
});
after(() => { server.close(); return db.destroy(); });

let token = '';

test('/ios/connexion: signed out, to the sign-in page and back here; signed in, a token for the app', async () => {
    const out = await call('/ios/connexion');
    assert.equal(out.status, 302);
    assert.equal(out.headers.get('location'), panel.getLoginUrl());
    assert.match(out.headers.get('set-cookie') ?? '', /fonte_ios_connexion=1/);

    // Signed in meanwhile: the panel's home page sends the browser back to the app's sign-in.
    const back = await call(panel.getUrl(), { cookie: `${cookie}; fonte_ios_connexion=1`, headers: { accept: 'text/html' } });
    assert.equal(back.status, 302);
    assert.equal(back.headers.get('location'), '/ios/connexion');

    const signed = await call('/ios/connexion', { cookie });
    assert.equal(signed.status, 302);
    const location = signed.headers.get('location') ?? '';
    assert.match(location, /^fonte:\/\/connexion\?token=[A-Za-z0-9_-]{43}$/);
    token = decodeURIComponent(location.split('token=')[1]);
    const row = await db('api_tokens').where('token_hash', hashToken(token)).first();
    assert.equal(row.user_id, user);
    assert.equal(row.name, 'iPhone');
    assert.notEqual(row.token_hash, token, 'only the hash is kept');

    // An address not confirmed yet: no token.
    const unverified = await call('/ios/connexion', { cookie: sessionCookie(other, 'zoe@ios.test') });
    assert.equal(unverified.status, 403);
    assert.match(await unverified.text(), /Confirme d(&#0?39;|')abord ton adresse/);
});

test('a bearer token acts as its account, without the X-Muscu header; a bad one gets 401', async () => {
    const ok = await call('/api/ios/sync', { method: 'POST', token, body: { since: null } });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.match(body.cursor, /^r\d+$/);
    assert.ok(body.exercises.length > 0, 'the catalog of the account (copied at its first request)');
    assert.ok((await db('api_tokens').where('token_hash', hashToken(token)).first()).last_used_at);

    assert.equal((await call('/api/ios/sync', { method: 'POST', token: 'not-a-real-token-but-long-enough', body: {} })).status, 401);
    assert.deepEqual(await (await call('/api/ios/ai', { token: 'x' })).json(), { error: 'Non connecté' });
    // An invalid bearer never falls back on the cookie.
    assert.equal((await call('/api/ios/ai', { token: 'not-a-real-token-but-long-enough', cookie })).status, 401);
    // The web API accepts the token too (writes without the header).
    assert.equal((await call('/api/sync', { method: 'POST', token, body: {} })).status, 409);
    assert.equal((await call('/api/ios/nope', { token })).status, 404);
    const broken = await fetch(`${base}/api/ios/sync`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"since":' });
    assert.equal(broken.status, 400);
    assert.deepEqual(await broken.json(), { error: 'JSON illisible.' });
});

test('the cookie path is unchanged: reads work, writes need X-Muscu and JSON', async () => {
    assert.equal((await call('/api/ios/ai', { cookie })).status, 200);
    assert.equal((await call('/api/sync', { method: 'POST', cookie, body: {} })).status, 403);
    assert.equal((await call('/api/sync', { method: 'POST', cookie, body: {}, headers: { 'x-muscu': '1' } })).status, 409, 'no workout in progress');
    assert.equal((await call('/api/ios/sync', { method: 'POST', cookie, body: {} })).status, 403);
    assert.equal((await call('/api/ios/sync', { method: 'POST', cookie, body: { since: null }, headers: { 'x-muscu': '1' } })).status, 200);
    assert.equal((await call('/api/ios/ai')).status, 401, 'nobody');
    // A cookie request has no token to revoke.
    assert.equal((await call('/api/ios/token', { method: 'DELETE', cookie, body: {}, headers: { 'x-muscu': '1' } })).status, 400);
});

test('sync round trip over HTTP: pushed rows come back, then a deletion from the site', async () => {
    const uuid = randomUUID().toUpperCase();
    const first = await (await call('/api/ios/sync', { method: 'POST', token, body: { since: null, food_entries: [{ uuid, date: '2026-12-14', meal: 'dejeuner', label: 'Pâtes, 250 g', kcal: 330, protein: 12, updated_at: '2026-12-14T12:30:00.000' }] } })).json();
    assert.ok(first.food_entries.some((f: any) => f.uuid === uuid.toLowerCase() && f.label === 'Pâtes, 250 g'));
    await db('food_entries').where({ user_id: user, uuid: uuid.toLowerCase() }).delete();
    const second = await (await call('/api/ios/sync', { method: 'POST', token, body: { since: first.cursor } })).json();
    assert.deepEqual(second.deleted, [{ kind: 'food_entry', uuid: uuid.toLowerCase() }]);
    assert.deepEqual(second.food_entries, []);
});

test('the AI routes go through the gates of the web: not given, switched off, not configured, quota', async () => {
    const state = await (await call('/api/ios/ai', { token })).json();
    assert.equal(state.allowed, false);
    assert.equal(state.enabled, true);
    assert.equal(state.requested, false);
    assert.equal(state.usage.chat.used, 0);
    assert.equal(typeof state.usage.chat.limit, 'number');
    assert.equal(typeof state.model, 'string');

    const refused = await call('/api/ios/coach', { method: 'POST', token, body: { message: 'Salut' } });
    assert.equal(refused.status, 403);
    assert.match((await refused.json()).error, /pas encore ouvert/);
    for (const [method, path, body] of [['POST', '/api/ios/nutrition/estimate', { text: 'une pomme' }], ['POST', '/api/ios/meal-plan', {}], ['POST', '/api/ios/weekly-review', {}], ['POST', `/api/ios/workouts/${randomUUID()}/review`, {}], ['POST', '/api/ios/coach/reset', {}]] as const) {
        assert.equal((await call(path, { method, token, body })).status, 403, path);
    }

    const asked = await (await call('/api/ios/ai/request', { method: 'POST', token, body: {} })).json();
    assert.equal(asked.sent, true);
    assert.equal(asked.requested, true);
    assert.match(asked.requestedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    await db('users').where('id', user).update({ ai_allowed: true });
    const off = await (await call('/api/ios/ai', { method: 'PUT', token, body: { enabled: false } })).json();
    assert.equal(off.allowed, true);
    assert.equal(off.enabled, false);
    assert.match((await (await call('/api/ios/coach', { method: 'POST', token, body: { message: 'Salut' } })).json()).error, /désactivées/);
    await call('/api/ios/ai', { method: 'PUT', token, body: { enabled: true } });
    assert.equal((await call('/api/ios/ai', { method: 'PUT', token, body: { enabled: 'oui' } })).status, 422);
    const unconfigured = await call('/api/ios/coach', { method: 'POST', token, body: { message: 'Salut' } });
    assert.equal(unconfigured.status, 403);
    assert.match((await unconfigured.json()).error, /pas configuré/);

    // Configured, but the daily quota is used up: 429 with the web's message, before any call to the API.
    process.env.COACH_API_KEY = 'test-key-never-used';
    process.env.AI_USER_DAILY_MESSAGES = '0';
    process.env.AI_USER_DAILY_NUTRITION = '0';
    process.env.AI_USER_DAILY_REVIEWS = '0';
    process.env.AI_USER_WEEKLY_REVIEWS = '0';
    const quota = await call('/api/ios/coach', { method: 'POST', token, body: { message: 'Salut' } });
    assert.equal(quota.status, 429);
    assert.match((await quota.json()).error, /Tu as utilisé tes 0 messages/);
    assert.equal((await call('/api/ios/nutrition/estimate', { method: 'POST', token, body: { text: 'une pomme' } })).status, 429);
    assert.equal((await call('/api/ios/nutrition/estimate', { method: 'POST', token, body: { text: ' ' } })).status, 422);
    assert.equal((await call('/api/ios/nutrition/estimate', { method: 'POST', token, body: { image: 'pas une photo !' } })).status, 422, 'unreadable photo');
    assert.equal((await call('/api/ios/nutrition/estimate', { method: 'POST', token, body: { image: 'A'.repeat(7_200_000) } })).status, 413, 'photo too big');
    assert.equal((await call('/api/ios/nutrition/estimate', { method: 'POST', token, body: { image: 'iVBORw0KGgo=', imageType: 'image/png' } })).status, 429, 'a photo passes the AI gates');
    assert.equal((await call('/api/ios/meal-plan', { method: 'POST', token, body: { days: 1 } })).status, 429);
    assert.equal((await call('/api/ios/weekly-review', { method: 'POST', token, body: {} })).status, 429);
    assert.equal((await call(`/api/ios/workouts/${randomUUID()}/review`, { method: 'POST', token, body: {} })).status, 404, 'unknown workout');
    assert.equal((await db('ai_usage').where('user_id', user)).length, 0, 'nothing was sent to the API');
});

test('coach, meal plan and reviews: what the app reads', async () => {
    const [messageId] = await db('coach_messages').insert({ user_id: user, role: 'assistant', content: '**Prêt.**', events: JSON.stringify(['Profil mis à jour']), created_at: '2026-12-14 08:00:00' });
    const [actionId] = await db('coach_actions').insert({ user_id: user, message_id: messageId, kind: 'archive_routines', payload: JSON.stringify({ routineIds: [] }), summary: 'Archiver des séances types : Push.', status: 'pending', created_at: '2026-12-14 08:00:00' });
    await db('coach_profile').insert({ user_id: user, key: 'objectif', value: 'force', updated_at: '2026-12-14 08:00:00' });
    const coach = await (await call('/api/ios/coach', { token })).json();
    assert.equal(coach.enabled, true);
    assert.deepEqual(coach.messages, [{ id: messageId, role: 'assistant', text: '**Prêt.**', createdAt: '2026-12-14T08:00:00Z', did: ['Profil mis à jour'], reported: false,
        actions: [{ id: actionId, label: 'Archivage (réversible)', summary: 'Archiver des séances types : Push.', status: 'pending', result: null, danger: false, added: false, confirmLabel: 'Confirmer' }] }]);
    assert.equal(coach.profile, 'objectif : force');

    const confirmed = await (await call(`/api/ios/coach/actions/${actionId}/confirm`, { method: 'POST', token, body: {} })).json();
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.status, 'done');
    assert.equal(confirmed.action.status, 'done');
    assert.equal((await call('/api/ios/coach/actions/99999/cancel', { method: 'POST', token, body: {} })).status, 404);
    assert.deepEqual(await (await call('/api/ios/coach/reset', { method: 'POST', token, body: {} })).json(), { ok: true });
    assert.deepEqual((await (await call('/api/ios/coach', { token })).json()).messages, []);

    const none = await (await call('/api/ios/meal-plan', { token })).json();
    assert.equal(none.status, 'none');
    assert.equal(none.plan, null);
    assert.deepEqual(none.defaults.meals, ['petit_dejeuner', 'dejeuner', 'collation', 'diner']);

    assert.equal(await (await call('/api/ios/weekly-review', { token })).json(), null);
    const review = JSON.stringify({ verdict: 'progres', headline: 'Bonne semaine', highlights: [], attention: null, next: [], sessions: ['Push'] });
    await db('weekly_reviews').insert({ user_id: user, week_start: '2026-12-07', content: review, created_at: '2026-12-13 18:00:00' });
    const weekly = await (await call('/api/ios/weekly-review', { token })).json();
    assert.equal(weekly.weekStart, '2026-12-07');
    assert.equal(weekly.createdAt, '2026-12-13T18:00:00Z');
    assert.equal(weekly.review.headline, 'Bonne semaine');
    assert.match(weekly.text, /\*\*En progrès\*\* · Bonne semaine/);
});

test('POST /api/ios/coach/messages/:id/report: only an answer of the coach to this account, once', async () => {
    const [answer] = await db('coach_messages').insert({ user_id: user, role: 'assistant', content: 'Fais 10 séries de 50.', created_at: '2026-12-15 08:00:00' });
    const [question] = await db('coach_messages').insert({ user_id: user, role: 'user', content: 'Salut', created_at: '2026-12-15 07:59:00' });
    const [theirs] = await db('coach_messages').insert({ user_id: other, role: 'assistant', content: 'Réponse de Zoé', created_at: '2026-12-15 08:00:00' });
    const report = (id: number | string, body: unknown = {}) => call(`/api/ios/coach/messages/${id}/report`, { method: 'POST', token, body });

    for (const id of [theirs, question, 99999, 'abc']) {
        const refused = await report(id);
        assert.equal(refused.status, 404, `message ${id}`);
        assert.deepEqual(await refused.json(), { error: 'Message introuvable.' });
    }
    const unknown = await report(answer, { reason: 'toString' });
    assert.equal(unknown.status, 422);
    assert.match((await unknown.json()).error, /Motif inconnu : choquant, dangereux, autre/);
    assert.equal((await report(answer, { text: 42 })).status, 422);
    assert.equal((await db('reports')).length, 0);

    const sent = await report(answer, { reason: 'dangereux', text: 'Beaucoup trop de volume. '.repeat(40) });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { ok: true });
    const [row] = await db('reports');
    assert.equal(row.kind, 'coach');
    assert.equal(row.target_user_id, user);
    assert.equal(row.reporter_user_id, user);
    assert.equal(row.target, String(answer));
    assert.equal(row.reason, 'dangereux');
    assert.equal(row.text.length, 500, 'text cut at 500 characters');
    assert.equal(row.snapshot, 'Fais 10 séries de 50.', 'a copy of the answer');
    assert.equal(row.status, 'open');

    // Again, without a reason: no second report while the first is open.
    assert.deepEqual(await (await report(answer)).json(), { ok: true });
    assert.equal((await db('reports')).length, 1);
    const coach = await (await call('/api/ios/coach', { token })).json();
    assert.equal(coach.messages.find((m: any) => m.id === answer).reported, true);
    assert.equal(coach.messages.find((m: any) => m.id === question).reported, false);
    // Kept after the conversation is cleared.
    await db('coach_messages').whereIn('id', [answer, question, theirs]).delete();
    assert.equal((await db('reports')).length, 1);
    await db('reports').delete();
});

test('DELETE /api/ios/token signs the phone out', async () => {
    const spare = await createToken(user, 'iPhone');
    assert.deepEqual(await (await call('/api/ios/token', { method: 'DELETE', token: spare })).json(), { ok: true });
    assert.equal((await call('/api/ios/ai', { token: spare })).status, 401);
    assert.equal((await call('/api/ios/ai', { token })).status, 200, 'the other tokens still work');
});

// A 1×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('public profile: read, save with the checks of the page, photo sent in base64', async () => {
    const first = await (await call('/api/ios/public-profile', { token })).json();
    assert.deepEqual({ ...first, sections: undefined }, { enabled: false, slug: '', suggestedSlug: 'paul', name: 'Paul', bio: '', avatar: null, url: null, sections: undefined });
    assert.deepEqual(first.sections[0], { key: 'stats', label: 'Mes chiffres des 7 derniers jours (séances, séries, volume, temps)', shown: true });
    assert.deepEqual(first.sections.filter((s: any) => s.shown).map((s: any) => s.key), ['stats', 'streak', 'muscles', 'records']);

    await savePublicProfile(other, { enabled: true, slug: 'zoe-ios', name: 'Zoé', bio: '', avatar: null, sections: [] });
    const put = (body: unknown) => call('/api/ios/public-profile', { method: 'PUT', token, body });
    const taken = await put({ slug: 'zoe-ios' });
    assert.equal(taken.status, 422);
    assert.deepEqual(await taken.json(), { error: 'Ce pseudo est déjà pris.' });
    assert.match((await (await put({ slug: 'A b' })).json()).error, /lettres minuscules/);
    assert.equal((await put({ bio: 'x'.repeat(161) })).status, 422);
    assert.equal((await put({ sections: ['stats', 'weight'] })).status, 422);
    assert.equal((await put({ enabled: 'oui' })).status, 422);
    assert.equal((await db('user_settings').where({ user_id: user, key: 'public_slug' })).length, 0, 'nothing saved');

    const saved = await (await put({ enabled: true, slug: 'Paul-iOS', name: 'Paulo', bio: 'Trois séances par semaine', sections: ['records', 'stats'] })).json();
    assert.equal(saved.slug, 'paul-ios');
    assert.equal(saved.suggestedSlug, null);
    assert.equal(saved.url, `${base}/u/paul-ios`);
    assert.deepEqual(saved.sections.filter((s: any) => s.shown).map((s: any) => s.key), ['stats', 'records']);

    const notImage = await call('/api/ios/public-profile/avatar', { method: 'POST', token, body: { image: Buffer.from('bonjour').toString('base64') } });
    assert.equal(notImage.status, 422);
    assert.deepEqual(await notImage.json(), { error: 'Envoie une image JPEG, PNG, GIF ou WebP.' });
    const tooBig = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(4096 * 1024)]).toString('base64');
    assert.deepEqual(await (await call('/api/ios/public-profile/avatar', { method: 'POST', token, body: { image: tooBig } })).json(), { error: 'La photo dépasse 4 Mo.' });
    assert.equal((await call('/api/ios/public-profile/avatar', { method: 'POST', token, body: {} })).status, 422);

    const withPhoto = await (await call('/api/ios/public-profile/avatar', { method: 'POST', token, body: { image: `data:image/png;base64,${PNG}` } })).json();
    assert.match(withPhoto.avatar.url, new RegExp(`^${base}/avatars/u${user}/[0-9a-f-]+\\.png\\?`));
    assert.match(withPhoto.avatar.expiresAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(withPhoto.avatar.download, '/api/ios/public-profile/avatar');
    const key = (await db('user_settings').where({ user_id: user, key: 'public_profile' }).first()).value.match(/"avatar":"([^"]+)"/)[1];
    assert.ok(avatars.exists(key));
    // The signed URL works while the profile is public; the download route always, with the token.
    const signed = await fetch(withPhoto.avatar.url);
    assert.equal(signed.status, 200);
    const download = await call('/api/ios/public-profile/avatar', { token });
    assert.equal(download.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(PNG, 'base64'));

    // A new photo replaces the old one (deleted); deleting it leaves no file.
    await call('/api/ios/public-profile/avatar', { method: 'POST', token, body: { image: PNG } });
    assert.equal(avatars.exists(key), false);
    const second = (await db('user_settings').where({ user_id: user, key: 'public_profile' }).first()).value.match(/"avatar":"([^"]+)"/)[1];
    const removed = await (await call('/api/ios/public-profile/avatar', { method: 'DELETE', token })).json();
    assert.equal(removed.avatar, null);
    assert.equal(removed.slug, 'paul-ios');
    assert.equal(avatars.exists(second), false);
    assert.deepEqual(await (await call('/api/ios/public-profile/avatar', { token })).json(), { error: 'Pas de photo de profil.' });
});

test('settings: planning, protein goal and calendar link of Réglages', async () => {
    const settings = await (await call('/api/ios/settings', { token })).json();
    assert.deepEqual(settings.account, { name: 'Paul', email: 'paul@ios.test' });
    assert.deepEqual(settings.schedule, { days: [], time: '18:00', duration: 75 });
    assert.deepEqual(settings.days[0], { value: 'mo', label: 'Lundi' });
    assert.equal(settings.days.length, 7);
    assert.deepEqual(settings.proteinGoal, { grams: 120, custom: false });
    assert.match(settings.calendar.url, new RegExp(`^${base}/calendar/[A-Za-z0-9_-]{20,40}\\.ics$`));
    assert.equal(settings.calendar.webcal, settings.calendar.url.replace('http:', 'webcal:'));
    assert.equal(settings.calendar.online, false);

    const put = (body: unknown) => call('/api/ios/settings', { method: 'PUT', token, body });
    for (const body of [{ schedule: { days: ['lundi'] } }, { schedule: { time: '25:00' } }, { schedule: { duration: 10 } }, { proteinGoal: 10 }, { schedule: { days: ['mo'] }, proteinGoal: 'beaucoup' }]) {
        assert.equal((await put(body)).status, 422, JSON.stringify(body));
    }
    assert.deepEqual((await (await call('/api/ios/settings', { token })).json()).schedule.days, [], 'nothing saved');
    const saved = await (await put({ schedule: { days: ['fr', 'mo', 'we'], time: '07:30', duration: 60 }, proteinGoal: 150 })).json();
    assert.deepEqual(saved.schedule, { days: ['mo', 'we', 'fr'], time: '07:30', duration: 60 });
    assert.deepEqual(saved.proteinGoal, { grams: 150, custom: true });
    const partial = await (await put({ schedule: { duration: 90 }, proteinGoal: null })).json();
    assert.deepEqual(partial.schedule, { days: ['mo', 'we', 'fr'], time: '07:30', duration: 90 });
    assert.equal(partial.proteinGoal.custom, false);

    const oldToken = settings.calendar.url.match(/calendar\/(.+)\.ics$/)[1];
    const renewed = await (await call('/api/ios/settings/calendar', { method: 'POST', token, body: {} })).json();
    assert.notEqual(renewed.calendar.url, settings.calendar.url);
    assert.equal(await userOfCalendarToken(oldToken), null, 'the old link stops working');
    assert.equal(await userOfCalendarToken(renewed.calendar.url.match(/calendar\/(.+)\.ics$/)[1]), user);
});

test('my data: the files of the page, history import and backup restore, seen by the next sync', async () => {
    const csvExport = await call('/api/ios/data/export?format=csv', { token });
    assert.equal(csvExport.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.match(csvExport.headers.get('content-disposition') ?? '', /attachment; filename="?muscu-historique-\d{4}-\d{2}-\d{2}\.csv"?/);
    const csv = Buffer.from(await csvExport.arrayBuffer()).toString('utf8');
    assert.match(csv, /^﻿Date,Séance,/, 'with the BOM, for Excel');
    assert.equal((await call('/api/ios/data/export?format=xml', { token })).status, 422);

    const { cursor } = await (await call('/api/ios/sync', { method: 'POST', token, body: { since: null } })).json();
    const strong = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
        + '2026-03-02 18:00:00,Jambes,1h 5m,Squat,1,100,5,,0,,,8\n'
        + '2026-03-02 18:00:00,Jambes,1h 5m,Hack Squat (Machine),1,80,10,,0,,,\n';
    const imported = await (await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'auto', content: strong } })).json();
    assert.deepEqual(imported, {
        kind: 'history', title: '1 séance(s) importée(s)', body: '2 séries (format Strong). 1 exercice(s) créé(s) : Hack Squat (Machine).',
        format: 'strong', formatLabel: 'Strong', workouts: 1, sets: 2, exercises: ['Hack Squat (Machine)'], skipped: 0,
    });
    const again = await (await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'strong', content: Buffer.from(strong).toString('base64'), encoding: 'base64' } })).json();
    assert.equal(again.skipped, 1);
    assert.equal(again.workouts, 0);
    const unknown = await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'auto', content: 'a,b\n1,2\n' } });
    assert.equal(unknown.status, 422);
    assert.match((await unknown.json()).error, /Format non reconnu/);
    assert.equal((await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'excel', content: strong } })).status, 422);
    assert.equal((await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'auto' } })).status, 422);

    // The imported rows reach the phone with the next sync (triggers of migration 0026).
    const synced = await (await call('/api/ios/sync', { method: 'POST', token, body: { since: cursor } })).json();
    const workout = synced.workouts.find((w: any) => w.name === 'Jambes');
    assert.ok(workout, 'the imported workout');
    assert.equal(workout.entries.length, 2);
    assert.ok(synced.exercises.some((e: any) => e.name === 'Hack Squat (Machine)'));

    // A backup of the account, then restored: same rows, same uuids, nothing deleted for the phone.
    const backupResponse = await call('/api/ios/data/export', { token });
    assert.equal(backupResponse.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.match(backupResponse.headers.get('content-disposition') ?? '', /muscu-sauvegarde-\d{4}-\d{2}-\d{2}\.json/);
    const backup = await backupResponse.text();
    assert.equal(JSON.parse(backup).format, 'muscu-backup');
    const notBackup = await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'backup', content: '{"hello":1}' } });
    assert.deepEqual(await notBackup.json(), { error: 'Ce fichier n\'est pas une sauvegarde Fonte.' });
    const restored = await (await call('/api/ios/data/import', { method: 'POST', token, body: { format: 'backup', content: Buffer.from(backup).toString('base64'), encoding: 'base64' } })).json();
    assert.equal(restored.kind, 'backup');
    assert.equal(restored.title, 'Sauvegarde restaurée');
    assert.match(restored.body, /^\d+ séance\(s\), \d+ série\(s\), \d+ séance\(s\) type, \d+ exercice\(s\)\.$/);
    assert.equal(restored.workouts, JSON.parse(backup).tables.workouts.length);
    const after = await (await call('/api/ios/sync', { method: 'POST', token, body: { since: synced.cursor } })).json();
    assert.ok(after.workouts.some((w: any) => w.uuid === workout.uuid), 'the restored workout comes back, same uuid');
    assert.ok(!after.deleted.some((d: any) => d.uuid === workout.uuid));
});

test('DELETE /api/ios/account: the e-mail address typed again, as on the site; never the last administrator', async () => {
    const [lina] = await db('users').insert({ name: 'Lina', email: 'lina@ios.test', password: '-', email_verified_at: '2026-01-01 00:00:00', role: 'admin' });
    const linaToken = await createToken(lina, 'iPhone');
    const wrong = await call('/api/ios/account', { method: 'DELETE', token: linaToken, body: { confirm: 'paul@ios.test' } });
    assert.equal(wrong.status, 422);
    assert.deepEqual(await wrong.json(), { error: 'L\'adresse ne correspond pas. Rien n\'a été supprimé.' });
    assert.equal((await call('/api/ios/account', { method: 'DELETE', token: linaToken })).status, 422);
    const admin = await call('/api/ios/account', { method: 'DELETE', token: linaToken, body: { confirm: 'lina@ios.test' } });
    assert.equal(admin.status, 409);
    assert.match((await admin.json()).error, /seul administrateur/);
    assert.ok(await db('users').where('id', lina).first());

    await db('users').where('id', lina).update({ role: 'user' });
    assert.deepEqual(await (await call('/api/ios/account', { method: 'DELETE', token: linaToken, body: { confirm: ' LINA@ios.test ' } })).json(), { ok: true });
    assert.equal(await db('users').where('id', lina).first(), undefined);
    assert.equal((await call('/api/ios/settings', { token: linaToken })).status, 401, 'its tokens went with it');
});
