// Reports of objectionable content: the form of a public profile (no account, honeypot, limit per address), the
// administrators' bell, the Signalements page (admins only: hide the profile, mark as handled), and account deletion.
import './setup.ts';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { actingAs, livewire, setCurrentPanel } from '@navette-js/panels/testing';
import { db, migrate } from '../src/database.ts';
import { ensureCatalog } from '../src/accounts.ts';
import panel from '../src/panels/app.ts';
import { loadSettings } from '../src/settings.ts';
import { getPublicProfile, publicProfilePage, savePublicProfile } from '../src/publicProfile.ts';
import { REPORTS_PER_HOUR, reportRoutes, resetReportLimits } from '../src/reports.ts';
import { ReportResource } from '../src/app/resources/ReportResource.ts';
import { deleteAccount } from '../src/erase.ts';
import { termsPage } from '../src/legal.ts';

const app = express();
app.use(reportRoutes);
app.get('/u/:slug', async (req, res, next) => {
    const page = await publicProfilePage(String(req.params.slug));
    if (!page) { next(); return; }
    res.type('html').send(page);
});
app.use((_req, res) => { res.status(404).send('Not found'); });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const verified = '2026-01-01 00:00:00';
let admin: number, ana: number, ben: number;

async function account(name: string, email: string, role = 'user'): Promise<number> {
    const [id] = await db('users').insert({ name, email, password: '-', email_verified_at: verified, role });
    await ensureCatalog(id);
    await loadSettings(id, true);
    return id;
}
const send = (slug: string, fields: Record<string, string>) => fetch(`${base}/u/${slug}/signaler`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
});
const bell = async (userId: number) => (await db('notifications').where('notifiable_id', userId)).length;

before(async () => {
    await migrate();
    setCurrentPanel(panel);
    admin = await account('Ada Admin', 'ada@reports.test', 'admin');
    ana = await account('Ana', 'ana@reports.test');
    ben = await account('Ben', 'ben@reports.test');
    await savePublicProfile(ana, { enabled: true, slug: 'ana', name: 'Ana', bio: 'Ma bio', avatar: null, sections: ['stats'] });
    await savePublicProfile(ben, { enabled: false, slug: 'ben', name: 'Ben', bio: '', avatar: null, sections: ['stats'] });
});
beforeEach(() => resetReportLimits());
after(() => { server.close(); return db.destroy(); });

test('the public page has a discreet report form, and the terms promise a check within 24 hours', async () => {
    const page = await (await fetch(`${base}/u/ana`)).text();
    assert.match(page, /<summary>Signaler ce profil<\/summary>/);
    assert.match(page, /action="\/u\/ana\/signaler"/);
    for (const reason of ['choquant', 'usurpation', 'spam', 'autre']) assert.match(page, new RegExp(`value="${reason}"`));
    assert.match(page, /name="website"/, 'the honeypot field');
    assert.match(termsPage(), /sous 24 heures/);
    assert.match(termsPage(), /choquant/);
});

test('a visitor reports a profile: stored, the admins are notified, a confirmation in French', async () => {
    const before = await bell(admin);
    const response = await send('ana', { reason: 'usurpation', text: 'Ce n\'est pas elle.', website: '' });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Merci, ton signalement est envoyé/);
    const [row] = await db('reports');
    assert.equal(row.kind, 'profile');
    assert.equal(row.target_user_id, ana);
    assert.equal(row.target, 'ana');
    assert.equal(row.reason, 'usurpation');
    assert.equal(row.text, 'Ce n\'est pas elle.');
    assert.equal(row.snapshot, 'Ana\nMa bio');
    assert.equal(row.reporter_user_id, null, 'no account');
    assert.equal(row.status, 'open');
    assert.equal(await bell(admin), before + 1);
    assert.equal(await bell(ana), 0, 'the account itself is not told');
    const notification = await db('notifications').where('notifiable_id', admin).orderBy('created_at', 'desc').first();
    assert.match(String(notification.data), /Usurpation/);
    assert.match(String(notification.data), /\/app\/signalements/);
});

test('refused: no reason, a private or unknown profile; a robot (honeypot) gets the same thanks, nothing stored', async () => {
    const count = (await db('reports')).length;
    const missing = await send('ana', { reason: 'toString' });
    assert.equal(missing.status, 422);
    assert.match(await missing.text(), /Choisis un motif/);
    assert.equal((await send('ben', { reason: 'spam' })).status, 404, 'private profile');
    assert.equal((await send('nobody', { reason: 'spam' })).status, 404);
    const robot = await send('ana', { reason: 'spam', text: 'buy now', website: 'http://spam.test' });
    assert.equal(robot.status, 200);
    assert.match(await robot.text(), /Merci/);
    assert.equal((await db('reports')).length, count);
});

test(`at most ${REPORTS_PER_HOUR} reports per hour from the same address`, async () => {
    const count = (await db('reports')).length;
    for (let i = 0; i < REPORTS_PER_HOUR; i++) assert.equal((await send('ana', { reason: 'spam' })).status, 200);
    const refused = await send('ana', { reason: 'spam' });
    assert.equal(refused.status, 429);
    assert.match(await refused.text(), /Réessaie dans une heure/);
    assert.equal((await db('reports')).length, count + REPORTS_PER_HOUR);
});

test('the Signalements page: admins only; hiding a profile closes the report', async () => {
    const pages = ReportResource.getPages();
    const reader = { id: ben, name: 'Ben', email: 'ben@reports.test' };
    await livewire(pages.index, {}, { user: reader }).assertForbidden();

    actingAs({ id: admin, name: 'Ada Admin', email: 'ada@reports.test' } as any);
    const [first] = await db('reports').orderBy('id').pluck('id');
    const all: number[] = await db('reports').pluck('id');
    await livewire(pages.index).assertOk().assertCanSeeTableRecords(all).assertSee('Usurpation');
    assert.equal(await ReportResource.getNavigationBadge(), String(all.length));

    await livewire(pages.index).assertTableActionVisible('hideProfile', first).callTableAction('hideProfile', first).assertNotified('Profil masqué');
    assert.equal((await getPublicProfile(ana)).enabled, false);
    assert.equal(await publicProfilePage('ana'), null);
    assert.equal((await db('reports').where('id', first).first()).status, 'done');
    assert.ok((await db('reports').where('id', first).first()).handled_at);
    assert.equal(await bell(ana), 1, 'the account is told');

    const second = all.find((id) => id !== first)!;
    await livewire(pages.index).callTableAction('done', second).assertNotified('Signalement traité');
    assert.equal((await db('reports').where('id', second).first()).status, 'done');
    await livewire(pages.index).assertTableActionHidden('done', second);
});

test('deleting an account removes the reports about it, and keeps its own without its id', async () => {
    const [mine] = await db('reports').insert({ kind: 'profile', target_user_id: ana, target: 'ana', reason: 'spam', reporter_user_id: ben, status: 'open', created_at: verified });
    await db('reports').insert({ kind: 'coach', target_user_id: ben, target: '1', reason: 'autre', reporter_user_id: ben, status: 'open', created_at: verified });
    await deleteAccount(ben);
    assert.equal((await db('reports').where('target_user_id', ben)).length, 0);
    assert.equal((await db('reports').where('id', mine).first()).reporter_user_id, null);
});
