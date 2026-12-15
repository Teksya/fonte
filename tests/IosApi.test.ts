// The iPhone app over HTTP: sign-in (/ios/connexion), bearer tokens, the cookie path of the web API left as it was, the
// sync round trip, and the AI routes' gates (never reaching the Claude API: refused before, or stopped by the quota).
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

delete process.env.COACH_API_KEY;
const app = express();
app.use(userMiddleware((req) => panel.user(req)));
app.use(iosConnect(panel));
app.use('/api/ios', iosApi);
app.use('/api', api);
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
    assert.deepEqual(coach.messages, [{ id: messageId, role: 'assistant', text: '**Prêt.**', createdAt: '2026-12-14T08:00:00Z', did: ['Profil mis à jour'],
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

test('DELETE /api/ios/token signs the phone out', async () => {
    const spare = await createToken(user, 'iPhone');
    assert.deepEqual(await (await call('/api/ios/token', { method: 'DELETE', token: spare })).json(), { ok: true });
    assert.equal((await call('/api/ios/ai', { token: spare })).status, 401);
    assert.equal((await call('/api/ios/ai', { token })).status, 200, 'the other tokens still work');
});
