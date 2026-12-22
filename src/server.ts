// Entry point: runs the migrations, then serves every panel of src/panels.
import { scheduleDatabaseBackups } from './backup.ts';
import { ownsPhoto, photos } from './photos.ts';
import express from 'express';
import { mkdirSync } from 'node:fs';
import { discoverPanels, panelNotFound, panelRouter } from '@navette-js/panels';
import { NavetteTimezone, views } from '@navette-js/support';
import { setLocale } from '@navette-js/support/i18n';
import { UploadStore, WireRuntime } from '@navette-js/wire';
import { migrate } from './database.ts';
import { scheduleWeeklyReviews } from './weekly.ts';
import { loadSettings, userOfCalendarToken } from './settings.ts';
import { legalPage, privacyPage, termsPage } from './legal.ts';
import { sharedRoutinePage } from './sharedRoutine.ts';
import { calendarFeed } from './calendar.ts';
import { withUser } from './context.ts';
import { api } from './api.ts';
import { iosApi, iosConnect } from './ios.ts';
import { userMiddleware } from './tokens.ts';
import { avatars, avatarVisible, publicProfilePage } from './publicProfile.ts';
import { reportRoutes } from './reports.ts';

const key = process.env.APP_KEY;
if (!key) throw new Error('APP_KEY is missing: start the server with `npm run dev` (it reads .env), or copy .env.example to .env and set APP_KEY.');
setLocale('fr');
// Dates are stored in UTC and shown in this time zone.
NavetteTimezone.set(process.env.APP_TIMEZONE ?? 'Europe/Paris');
mkdirSync('storage/public', { recursive: true });

for (const name of await migrate()) console.log(`Migrated ${name}`);
// View components: <x-name> in any view renders src/components/name.ejs (`npx navette make:component name`).
views.components(new URL('./components/', import.meta.url));

const app = express();
// Behind a reverse proxy (Caddy, nginx) that serves HTTPS: TRUST_PROXY=1 in .env.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
// Uploaded files that are public (FileUpload with the public disk).
app.use('/storage', express.static('storage/public', { dotfiles: 'deny', index: false }));
// Icons, web app manifest and phone styles (home screen install).
// The service worker and the offline page are never kept stale by the browser's cache.
app.use(express.static('public', {
    dotfiles: 'deny', index: false, maxAge: '1d',
    setHeaders: (res, file) => { if (/[\\/](sw|app|offline)\.(js|html)$/.test(file) || /[\\/]js[\\/]/.test(file)) res.setHeader('Cache-Control', 'no-cache'); },
}));
// three.js, for the 3D muscle map of the dashboard (served from the installed package: no CDN).
app.use('/vendor/three', express.static('node_modules/three/build', { dotfiles: 'deny', index: false, maxAge: '30d' }));
// Each panel has its own runtime (its own Livewire endpoint and components).
const panels = await discoverPanels(new URL('./panels/', import.meta.url));
// The signed-in user of each request (panel session, or API token of the iPhone app on /api/...): all personal data is
// read and written for them only.
app.use(userMiddleware(async (req) => (panels[0] ? panels[0].user(req) : null)));
// The iPhone app: sign-in (/ios/connexion gives a token to the app) and its JSON API (sync, coach, nutrition, reviews).
if (panels[0]) app.use(iosConnect(panels[0]));
app.use('/api/ios', iosApi);
// JSON endpoints for the phone (offline workout, notifications, exports).
app.use('/api', api);
// Reports of a public profile, sent from its page without an account (src/reports.ts).
app.use(reportRoutes);
for (const panel of panels) {
    app.use(panelRouter(panel, new WireRuntime({ key, uploads: new UploadStore('storage/tmp', key) })));
}
// Progress photos: signed URL + signed-in owner of the photo.
app.use('/photos', async (req, res, next) => { if (await ownsPhoto(req.path)) next(); else res.status(404).send('Not found'); }, photos.serve());
// Profile photos: only those of a public profile (or of the signed-in account), with a signed URL.
app.use('/avatars', async (req, res, next) => { if (await avatarVisible(req.path)) next(); else res.status(404).send('Not found'); }, avatars.serve());
// Public profiles, without sign-in: /u/<pseudo>, only when the account made it public.
app.get('/u/:slug', async (req, res, next) => {
    const page = await publicProfilePage(String(req.params.slug));
    if (!page) { next(); return; }
    res.type('html').set('Cache-Control', 'no-cache').send(page);
});
// Calendar subscription (Google, Apple, Outlook): /calendar/<secret>.ics, no login (the secret designates the account).
app.get('/calendar/:file', async (req, res) => {
    const userId = await userOfCalendarToken(String(req.params.file).replace(/\.ics$/, ''));
    if (userId === null) { res.status(404).send('Not found'); return; }
    const appUrl = process.env.APP_URL ?? `${req.protocol}://${req.get('host')}`;
    const feed = await withUser(userId, async () => { await loadSettings(userId); return calendarFeed(appUrl); });
    res.set('Content-Type', 'text/calendar; charset=utf-8').set('Cache-Control', 'no-cache').send(feed);
});
// A session template shared from the iPhone app: its content is after the « # », so it never reaches the server.
app.get('/partage', (_req, res) => { res.type('html').send(sharedRoutinePage()); });
// Legal notice, privacy policy and terms of use: public, linked from the sign-in pages and Réglages.
app.get('/confidentialite', (_req, res) => { res.type('html').send(privacyPage()); });
app.get('/mentions-legales', (_req, res) => { res.type('html').send(legalPage()); });
app.get('/conditions', (_req, res) => { res.type('html').send(termsPage()); });
app.get('/', (_req, res) => res.redirect('/app'));
// Old address of the app (installed shortcuts, calendar links): sent to the new one.
app.use('/admin', (req, res) => res.redirect(301, '/app' + (req.url === '/' ? '' : req.url)));
// Any other URL: the 404 page of the first panel.
if (panels[0]) app.use(panelNotFound(panels[0]));

// PORT from .env, else the port a hosting panel gives (Pterodactyl, Pelican: SERVER_PORT), else 3000.
const port = Number(process.env.PORT || process.env.SERVER_PORT || 3000);
// 127.0.0.1 behind a reverse proxy on the same machine; 0.0.0.0 in a container reached from outside.
const host = process.env.HOST || '127.0.0.1';
// The coach writes the weekly review on Sunday evening.
scheduleWeeklyReviews();
// A copy of the whole database every day (database/backups/auto-YYYYMMDD.sqlite, last 14 kept).
scheduleDatabaseBackups();

app.listen(port, host, () => {
    console.log(`\n  ${process.env.APP_NAME ?? 'Navette'} is running:`);
    console.log(`  App  http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/app`);
});
