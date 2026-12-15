// The account pages of the site, for the iPhone app (mounted in /api/ios by src/ios.ts): public profile, settings of
// Réglages that are not about the AI nor the web page itself, account deletion, and "Mes données" (export, import,
// restore). Every route reuses the code of the page it replaces. Documented in docs/api-ios.md: keep both in step.
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { UploadStore } from '@navette-js/wire';
import { exportBackup, parseBackup, restoreBackup, restoreSummary } from './backup.ts';
import { uid } from './context.ts';
import { db } from './database.ts';
import { ImportSource, Weekday } from './enums.ts';
import { deleteAccount, deletionBlocker } from './erase.ts';
import { exportHistoryCsv, importHistoryCsv, importSummary, type ImportFormat } from './history.ts';
import { proteinGoal, setProteinGoal } from './protein.ts';
import {
    AVATAR_ROOT, avatars, getPublicProfile, savePublicProfile, SECTIONS, suggestSlug, type PublicProfile, type Section,
} from './publicProfile.ts';
import { getCalendarToken, getSchedule, regenerateCalendarToken, setSchedule, type Schedule } from './settings.ts';

type Row = Record<string, any>;

export const iosAccount = express.Router();

/** An async route whose errors end as JSON (error handler of src/ios.ts). */
const route = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };
const fail = (res: Response, status: number, error: string) => { res.status(status).json({ error }); };

/** Address of the site, for the links shown to the user (as the calendar route of src/server.ts). */
const siteUrl = (req: Request) => (process.env.APP_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

// ---------- Public profile (page Profil public) ----------

/** Same limits as the page's form. */
const AVATAR_MAX_BYTES = 4096 * 1024;
const NAME_MAX = 40;
const BIO_MAX = 160;
/** A signed photo URL lasts as long as on the public page. */
const AVATAR_URL_HOURS = 6;

let uploads: UploadStore | null = null;
/** Temporary files of the uploads, typed like a browser upload of the page (same detection, same folder as the server). */
const uploadStore = () => (uploads ??= new UploadStore(path.resolve('storage/tmp'), process.env.APP_KEY ?? 'test-key-not-a-secret'));

async function profileDto(req: Request, profile: PublicProfile) {
    const site = siteUrl(req);
    const expires = new Date(Date.now() + AVATAR_URL_HOURS * 3600_000);
    const signed = profile.avatar && avatars.exists(profile.avatar) ? avatars.temporaryUrl(profile.avatar, expires) : null;
    return {
        enabled: profile.enabled,
        slug: profile.slug,
        // A first pseudo from the name, as the page fills its field, while none is saved.
        suggestedSlug: profile.slug ? null : await suggestSlug(uid()),
        name: profile.name,
        bio: profile.bio,
        avatar: signed ? { url: `${site}${signed}`, expiresAt: expires.toISOString().replace(/\.\d{3}Z$/, 'Z'), download: '/api/ios/public-profile/avatar' } : null,
        sections: (Object.keys(SECTIONS) as Section[]).map((key) => ({ key, label: SECTIONS[key], shown: profile.sections.includes(key) })),
        url: profile.slug ? `${site}/u/${profile.slug}` : null,
    };
}

/** Saves the profile like the page's « Enregistrer »: a pseudo is needed, the suggested one when none was ever chosen. */
async function saveProfile(profile: PublicProfile): Promise<void> {
    await savePublicProfile(uid(), { ...profile, slug: profile.slug || await suggestSlug(uid()) });
}

iosAccount.get('/public-profile', route(async (req, res) => {
    res.json(await profileDto(req, await getPublicProfile(uid())));
}));

iosAccount.put('/public-profile', route(async (req, res) => {
    const body: Row = req.body ?? {};
    const current = await getPublicProfile(uid());
    const next: PublicProfile = { ...current };
    if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean') { fail(res, 422, 'Indique enabled : true ou false.'); return; }
        next.enabled = body.enabled;
    }
    if (body.slug !== undefined) {
        if (typeof body.slug !== 'string' || !body.slug.trim()) { fail(res, 422, 'Choisis un pseudo.'); return; }
        next.slug = body.slug;
    }
    for (const [key, max, label] of [['name', NAME_MAX, 'Le nom affiché'], ['bio', BIO_MAX, 'La bio']] as const) {
        if (body[key] === undefined) continue;
        if (body[key] !== null && typeof body[key] !== 'string') { fail(res, 422, `${label} doit être un texte.`); return; }
        const value = String(body[key] ?? '');
        if (value.length > max) { fail(res, 422, `${label} fait ${max} caractères au plus.`); return; }
        next[key] = value;
    }
    if (body.sections !== undefined) {
        if (!Array.isArray(body.sections) || body.sections.some((key: unknown) => typeof key !== 'string' || !(key in SECTIONS))) {
            fail(res, 422, `Parties inconnues : choisis parmi ${Object.keys(SECTIONS).join(', ')}.`);
            return;
        }
        next.sections = [...new Set(body.sections as Section[])];
    }
    try {
        await saveProfile(next);
    } catch (error) {
        // An invalid or taken pseudo (src/publicProfile.ts), with the page's message.
        fail(res, 422, (error as Error).message);
        return;
    }
    res.json(await profileDto(req, await getPublicProfile(uid())));
}));

/** The photo itself, for the phone (the signed URL of /avatars only works while the profile is public). */
iosAccount.get('/public-profile/avatar', route(async (_req, res) => {
    const { avatar } = await getPublicProfile(uid());
    if (!avatar || !avatars.exists(avatar)) { fail(res, 404, 'Pas de photo de profil.'); return; }
    const info = await avatars.info(avatar);
    res.set('Cache-Control', 'private, no-cache').type(info?.type ?? 'application/octet-stream').sendFile(path.join(AVATAR_ROOT, ...avatar.split('/')));
}));

iosAccount.post('/public-profile/avatar', route(async (req, res) => {
    const image = typeof req.body?.image === 'string' ? req.body.image.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '') : '';
    const content = image && /^[A-Za-z0-9+/_-]+={0,2}$/.test(image) ? Buffer.from(image, 'base64') : Buffer.alloc(0);
    if (!content.length) { fail(res, 422, 'Envoie une photo : image en base64 dans « image ».'); return; }
    if (content.length > AVATAR_MAX_BYTES) { fail(res, 422, 'La photo dépasse 4 Mo.'); return; }
    const store = uploadStore();
    const id = await store.storeContent('photo', content);
    const file = store.resolve(id)!;
    // The page's field accepts images only (`image/*`), recognized from their content: JPEG, PNG, GIF or WebP.
    if (!file.type.startsWith('image/')) { store.remove(id); fail(res, 422, 'Envoie une image JPEG, PNG, GIF ou WebP.'); return; }
    let key: string;
    try {
        key = await avatars.store(file, `u${uid()}`, null, { move: true });
    } finally {
        store.remove(id);
    }
    try {
        // The previous photo is deleted when it is replaced.
        await saveProfile({ ...(await getPublicProfile(uid())), avatar: key });
    } catch (error) {
        avatars.delete(key);
        throw error;
    }
    res.json(await profileDto(req, await getPublicProfile(uid())));
}));

iosAccount.delete('/public-profile/avatar', route(async (req, res) => {
    const profile = await getPublicProfile(uid());
    if (profile.avatar) await saveProfile({ ...profile, avatar: null });
    res.json(await profileDto(req, await getPublicProfile(uid())));
}));

// ---------- Settings (page Réglages: planning, protein goal, calendar link) ----------

async function settingsDto(req: Request) {
    const user = await db('users').where('id', uid()).first('name', 'email');
    const goal = await proteinGoal();
    const site = siteUrl(req);
    const url = `${site}/calendar/${getCalendarToken()}.ics`;
    return {
        account: { name: String(user?.name ?? ''), email: String(user?.email ?? '') },
        schedule: getSchedule(),
        days: Weekday.values().map((value) => ({ value, label: Weekday.getLabel(value) ?? value })),
        proteinGoal: { grams: goal.grams, custom: goal.custom },
        calendar: { url, webcal: url.replace(/^https?:/, 'webcal:'), online: /^https:/.test(site) },
    };
}

iosAccount.get('/settings', route(async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await settingsDto(req));
}));

iosAccount.put('/settings', route(async (req, res) => {
    const body: Row = req.body ?? {};
    // Everything is checked before anything is saved.
    const schedule: Partial<Schedule> = {};
    if (body.schedule !== undefined) {
        const sent: Row = body.schedule;
        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) { fail(res, 422, 'schedule doit être un objet.'); return; }
        if (sent.days !== undefined) {
            const days = Weekday.values() as string[];
            if (!Array.isArray(sent.days) || sent.days.some((day: unknown) => !days.includes(day as string))) {
                fail(res, 422, `Jours inconnus : choisis parmi ${days.join(', ')}.`);
                return;
            }
            schedule.days = days.filter((day) => sent.days.includes(day));
        }
        if (sent.time !== undefined) {
            if (typeof sent.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(sent.time)) { fail(res, 422, 'Heure invalide : HH:MM, par exemple 18:30.'); return; }
            schedule.time = sent.time;
        }
        if (sent.duration !== undefined) {
            if (!Number.isInteger(sent.duration) || sent.duration < 15 || sent.duration > 240) { fail(res, 422, 'Durée d\'une séance : de 15 à 240 minutes.'); return; }
            schedule.duration = sent.duration;
        }
    }
    const goal = body.proteinGoal;
    if (goal !== undefined && goal !== null && (!Number.isInteger(goal) || goal < 20 || goal > 400)) {
        fail(res, 422, 'Objectif de protéines : de 20 à 400 g par jour, ou null pour le calcul automatique.');
        return;
    }
    if (Object.keys(schedule).length) await setSchedule(schedule);
    if (goal !== undefined) await setProteinGoal(goal);
    res.json(await settingsDto(req));
}));

/** « Nouveau lien »: the old calendar link stops working. */
iosAccount.post('/settings/calendar', route(async (req, res) => {
    await regenerateCalendarToken();
    res.json(await settingsDto(req));
}));

// ---------- Account deletion (page Réglages, « Supprimer mon compte ») ----------

iosAccount.delete('/account', route(async (req, res) => {
    const user = await db('users').where('id', uid()).first('email');
    const email = String(user?.email ?? '');
    // As on the site: the account's e-mail address typed again.
    if (typeof req.body?.confirm !== 'string' || req.body.confirm.trim().toLowerCase() !== email.toLowerCase()) {
        fail(res, 422, 'L\'adresse ne correspond pas. Rien n\'a été supprimé.');
        return;
    }
    const blocker = await deletionBlocker(uid());
    if (blocker) { fail(res, 409, blocker); return; }
    await deleteAccount(uid());
    res.json({ ok: true });
}));

// ---------- My data (page Mes données) ----------

const today = () => new Date().toISOString().slice(0, 10);

/** The files of the page's buttons, as /api/export/... gives them. */
iosAccount.get('/data/export', route(async (req, res) => {
    const format = String(req.query.format ?? 'backup');
    res.set('Cache-Control', 'no-store');
    if (format === 'csv') {
        res.set('Content-Type', 'text/csv; charset=utf-8').attachment(`muscu-historique-${today()}.csv`).send(await exportHistoryCsv());
    } else if (format === 'backup') {
        res.set('Content-Type', 'application/json; charset=utf-8').attachment(`muscu-sauvegarde-${today()}.json`).send(JSON.stringify(await exportBackup()));
    } else {
        fail(res, 422, 'Format d\'export inconnu : csv ou backup.');
    }
}));

/** Size limits of the page's file fields: 10 Mo for a CSV history, 50 Mo for a backup. */
const IMPORT_MAX_BYTES = { csv: 10240 * 1024, backup: 51200 * 1024 };

iosAccount.post('/data/import', route(async (req, res) => {
    const body: Row = req.body ?? {};
    const format = String(body.format ?? '');
    const csv = (ImportSource.values() as string[]).includes(format);
    if (!csv && format !== 'backup') { fail(res, 422, `Format d'import inconnu : ${[...ImportSource.values(), 'backup'].join(', ')}.`); return; }
    if (typeof body.content !== 'string' || !body.content) { fail(res, 422, 'Choisis un fichier.'); return; }
    const encoding = body.encoding ?? 'text';
    if (encoding !== 'text' && encoding !== 'base64') { fail(res, 422, 'encoding : text ou base64.'); return; }
    const bytes = encoding === 'base64' ? Buffer.from(body.content, 'base64') : Buffer.from(body.content, 'utf8');
    const max = csv ? IMPORT_MAX_BYTES.csv : IMPORT_MAX_BYTES.backup;
    if (bytes.length > max) { fail(res, 422, `Fichier trop gros : ${max / 1024 / 1024} Mo au plus.`); return; }
    const text = bytes.toString('utf8');
    try {
        if (csv) {
            const result = await importHistoryCsv(text, format as ImportFormat, body.pounds === true);
            res.json({
                kind: 'history', ...importSummary(result),
                format: result.format, formatLabel: ImportSource.getLabel(result.format) ?? result.format,
                workouts: result.workouts, sets: result.sets, exercises: result.exercises, skipped: result.skipped,
            });
        } else {
            const result = await restoreBackup(parseBackup(text));
            res.json({ kind: 'backup', ...restoreSummary(result), workouts: result.workouts, sets: result.sets, routines: result.routines, exercises: result.exercises });
        }
    } catch (error) {
        // The page shows the message of any failure (unknown format, empty file, not a backup…).
        fail(res, 422, error instanceof Error ? error.message : String(error));
    }
}));
