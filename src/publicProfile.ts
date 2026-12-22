// Public profile: a page anyone can open without an account (/u/<pseudo>), to show friends what you are lifting. It is off
// until the account switches it on, and shows only the parts the account picked (records, figures of the week, the 3D
// map of the muscles worked, last workouts). Never shown: e-mail, measurements, weight, photos of progress, nutrition,
// notes, or anything about the coach.
import path from 'node:path';
import { LocalFileStorage } from '@navette-js/forms';
import { e } from '@navette-js/support/ui';
import { currentUserId, withUser } from './context.ts';
import { db, mine } from './database.ts';
import { Muscle } from './enums.ts';
import { kg, shortDate } from './gym.ts';
import { profileReportForm, REPORT_STYLE } from './reports.ts';
import { recentRecords, setsPerMuscle, trainingMinutes, weekStreak, weekSummary } from './stats.ts';

/** What a profile can show, in the order of the page. */
export const SECTIONS = {
    stats: 'Mes chiffres des 7 derniers jours (séances, séries, volume, temps)',
    streak: 'Ma régularité (semaines d\'affilée)',
    muscles: 'Les muscles travaillés en 3D, 7 derniers jours',
    records: 'Mes meilleures charges',
    recent: 'Mes dernières séances',
    since: 'Ma date d\'inscription',
} as const;
export type Section = keyof typeof SECTIONS;
export const DEFAULT_SECTIONS: Section[] = ['stats', 'streak', 'muscles', 'records'];

export type PublicProfile = { enabled: boolean; slug: string; name: string; bio: string; avatar: string | null; sections: Section[] };

/** Profile photos: private files, served only while the profile is public (or to their owner), through signed URLs. */
export const AVATAR_ROOT = path.resolve(process.env.AVATAR_DIR ?? 'storage/avatars');
export const avatars = new LocalFileStorage(AVATAR_ROOT, '/avatars', {
    visibility: 'private',
    key: process.env.APP_KEY ?? 'test-key-not-a-secret',
});

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

/** A pseudo made from a name: "Élodie Martin" gives "elodie-martin". */
export function slugify(text: string): string {
    return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
}

async function setting(userId: number, key: string): Promise<string | undefined> {
    return (await db('user_settings').where({ user_id: userId, key }).first('value'))?.value;
}
const save = (userId: number, key: string, value: string) =>
    db('user_settings').insert({ user_id: userId, key, value }).onConflict(['user_id', 'key']).merge();

export async function getPublicProfile(userId: number): Promise<PublicProfile> {
    let stored: Partial<PublicProfile> = {};
    try { stored = JSON.parse((await setting(userId, 'public_profile')) ?? '{}'); } catch { /* defaults */ }
    const user = await db('users').where('id', userId).first('name');
    const sections = Array.isArray(stored.sections) ? stored.sections.filter((key): key is Section => key in SECTIONS) : DEFAULT_SECTIONS;
    return {
        enabled: Boolean(stored.enabled),
        slug: (await setting(userId, 'public_slug')) ?? '',
        name: String(stored.name ?? '').trim() || String(user?.name ?? '').split(' ')[0] || '',
        bio: String(stored.bio ?? ''),
        avatar: stored.avatar ? String(stored.avatar) : null,
        sections,
    };
}

/** The account that has this pseudo, or null. */
export async function userOfSlug(slug: string): Promise<number | null> {
    const row = await db('user_settings').where({ key: 'public_slug', value: slug.toLowerCase() }).first('user_id');
    return row ? Number(row.user_id) : null;
}

/** A first pseudo for an account that has none, from its name, made unique with a number when taken. */
export async function suggestSlug(userId: number): Promise<string> {
    const user = await db('users').where('id', userId).first('name');
    const base = slugify(String(user?.name ?? '')).slice(0, 24) || 'athlete';
    let slug = base.length >= 3 ? base : `${base}-fonte`;
    for (let n = 2; ![null, userId].includes(await userOfSlug(slug)); n++) slug = `${base}-${n}`;
    return slug;
}

/** Why this pseudo cannot be used by this account, or null. */
export async function slugProblem(slug: string, userId: number): Promise<string | null> {
    if (!SLUG_PATTERN.test(slug)) return '3 à 30 caractères : lettres minuscules, chiffres et tirets, sans tiret au début ni à la fin.';
    const owner = await userOfSlug(slug);
    return owner !== null && owner !== userId ? 'Ce pseudo est déjà pris.' : null;
}

/** Saves the profile; refuses a pseudo that is invalid or taken. The previous photo is deleted when it is replaced. */
export async function savePublicProfile(userId: number, value: PublicProfile): Promise<void> {
    const slug = value.slug.trim().toLowerCase();
    const problem = await slugProblem(slug, userId);
    if (problem) throw new Error(problem);
    const previous = await getPublicProfile(userId);
    const sections = value.sections.filter((key) => key in SECTIONS);
    await save(userId, 'public_slug', slug);
    await save(userId, 'public_profile', JSON.stringify({
        enabled: Boolean(value.enabled),
        name: value.name.trim().slice(0, 40),
        bio: value.bio.trim().slice(0, 160),
        avatar: value.avatar,
        sections,
    }));
    if (previous.avatar && previous.avatar !== value.avatar) deleteAvatar(previous.avatar);
}

export function deleteAvatar(key: string): void {
    try { avatars.delete(key); } catch (error) { console.error('Photo de profil non supprimée :', key, error); }
}

/** Express guard of /avatars: the photo of a public profile, or of the signed-in account. The signature is checked after. */
export async function avatarVisible(requestPath: string): Promise<boolean> {
    let key: string;
    try { key = decodeURIComponent(requestPath).replace(/^\/+/, ''); } catch { return false; }
    if (!key) return false;
    const rows: { user_id: number; value: string }[] = await db('user_settings').where('key', 'public_profile').where('value', 'like', `%${key.replace(/[%_]/g, '')}%`).select('user_id', 'value');
    for (const row of rows) {
        try {
            const profile = JSON.parse(row.value);
            if (profile.avatar === key && (profile.enabled || Number(row.user_id) === currentUserId())) return true;
        } catch { /* skip */ }
    }
    return false;
}

const fr = (n: number) => n.toLocaleString('fr-FR');
const duration = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`);
const time = (value: string) => new Date(String(value).replace(' ', 'T') + 'Z').getTime();
const BACK = ['dos', 'triceps', 'ischios', 'fessiers', 'mollets', 'lombaires'];

/** Best estimated 1RM of each exercise (lifts with a weight only), heaviest first. */
export async function bestLifts(limit = 6) {
    const rows: any[] = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm').where('exercises.kind', '!=', 'cardio')
        .select('exercises.name', 'workout_sets.exercise_id', 'workout_sets.e1rm', 'workout_sets.weight', 'workout_sets.reps', 'workout_sets.done_at');
    const best = new Map<number, any>();
    for (const row of rows) if (!best.has(row.exercise_id) || Number(row.e1rm) > Number(best.get(row.exercise_id).e1rm)) best.set(row.exercise_id, row);
    return [...best.values()].sort((a, b) => Number(b.e1rm) - Number(a.e1rm)).slice(0, limit);
}

/** Everything the page shows, computed as the profile's owner, for the sections they picked only. */
export async function publicProfileData(userId: number) {
    const profile = await getPublicProfile(userId);
    const on = (key: Section) => profile.sections.includes(key);
    return withUser(userId, async () => {
        const user = await db('users').where('id', userId).first('created_at');
        const [week, before, minutes, streak, records30] = on('stats')
            ? await Promise.all([weekSummary(), weekSummary(7), trainingMinutes(), on('streak') ? weekStreak() : Promise.resolve(0), recentRecords(30)])
            : [null, null, 0, on('streak') ? await weekStreak() : 0, []];
        let muscles: { key: string; label: string; perWeek: number; back: boolean }[] = [];
        if (on('muscles')) {
            const count = new Map((await setsPerMuscle(7)).map((row: any) => [row.muscle, Number(row.n)]));
            muscles = Muscle.values().filter((key) => key !== 'cardio' && key !== 'autre')
                .map((key) => ({ key, label: Muscle.getLabel(key) ?? key, perWeek: count.get(key) ?? 0, back: BACK.includes(key) }));
        }
        const recent = on('recent')
            ? await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').orderBy('started_at', 'desc').limit(5)
                .select('id', 'name', 'started_at', 'ended_at', mine('workout_sets').count('*').where('is_warmup', false).whereRaw('workout_sets.workout_id = workouts.id').as('sets'))
            : [];
        return {
            profile,
            since: on('since') && user?.created_at ? String(user.created_at) : null,
            week, before, minutes, records30: (records30 as unknown[]).length,
            streak: on('streak') ? streak : null,
            muscles,
            lifts: on('records') ? await bestLifts() : [],
            recent: recent as { id: number; name: string | null; started_at: string; ended_at: string; sets: number }[],
        };
    });
}

const appUrl = () => (process.env.APP_URL ?? '').replace(/\/$/, '');

/** The public page of a pseudo, or null when there is none or it is not public. */
export async function publicProfilePage(slug: string): Promise<string | null> {
    const userId = await userOfSlug(slug);
    if (userId === null || (await db('users').where('id', userId).first('suspended_at'))?.suspended_at) return null;
    const data = await publicProfileData(userId);
    const { profile } = data;
    if (!profile.enabled) return null;
    const app = e(process.env.APP_NAME ?? 'Fonte');
    const name = e(profile.name || profile.slug);
    const avatarUrl = profile.avatar && avatars.exists(profile.avatar) ? avatars.temporaryUrl(profile.avatar, new Date(Date.now() + 6 * 3600 * 1000)) : null;
    const initials = e((profile.name || profile.slug).split(/\s+/).map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase());
    const change = (now: number, previous: number, unit = '') => {
        const diff = Math.round((now - previous) * 10) / 10;
        if (!diff) return 'comme la semaine d\'avant';
        return `${diff > 0 ? '+' : '−'}${fr(Math.abs(diff))}${unit} vs 7 jours avant`;
    };

    const stats: string[] = [];
    if (data.week && data.before) {
        stats.push(stat('Séances', fr(data.week.workouts), change(data.week.workouts, data.before.workouts)));
        stats.push(stat('Séries de travail', fr(data.week.sets), change(data.week.sets, data.before.sets)));
        stats.push(stat('Volume soulevé', `${fr(data.week.volume)} kg`, change(data.week.volume, data.before.volume, ' kg')));
        stats.push(stat('Temps à la salle', duration(data.minutes), data.records30 ? `${data.records30} record${data.records30 > 1 ? 's' : ''} battu${data.records30 > 1 ? 's' : ''} en 30 jours` : 'sur 7 jours'));
    }
    if (data.streak !== null) stats.push(stat('Régularité', `${data.streak} sem.`, data.streak ? 'd\'affilée avec au moins une séance' : 'la série repart cette semaine'));

    const muscles = data.muscles.length ? `
<section class="card">
  <div id="muscles" class="muscles"></div>
</section>` : '';

    const lifts = data.lifts.length ? `
<section class="card">
  <h2>Meilleures charges</h2>
  <p class="sub">1RM estimé : la charge qu'on pourrait soulever une fois, calculée depuis la meilleure série</p>
  <ol class="lifts">${data.lifts.map((lift, index) => `
    <li><span class="rank">${index + 1}</span><span class="what"><span class="ex">${e(lift.name)}</span><span class="set">${e(kg(lift.weight))} × ${e(String(lift.reps))} · ${e(shortDate(lift.done_at))}</span></span><span class="e1rm">${e(kg(Math.round(Number(lift.e1rm))))}</span></li>`).join('')}
  </ol>
</section>` : '';

    const recent = data.recent.length ? `
<section class="card">
  <h2>Dernières séances</h2>
  <ul class="recent">${data.recent.map((workout) => `
    <li><span class="ex">${e(workout.name || 'Séance libre')}</span><span class="set">${e(shortDate(workout.started_at))} · ${e(duration(Math.max(0, Math.round((time(workout.ended_at) - time(workout.started_at)) / 60000))))} · ${Number(workout.sets)} séries</span></li>`).join('')}
  </ul>
</section>` : '';

    const empty = !stats.length && !muscles && !lifts && !recent ? '<section class="card"><p class="sub">Rien à montrer pour l\'instant.</p></section>' : '';
    const since = data.since ? `<p class="meta">Sur ${app} depuis ${e(new Date(data.since.replace(' ', 'T') + 'Z').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</p>` : '';
    const url = appUrl() ? `${e(appUrl())}/u/${e(profile.slug)}` : '';
    const description = e(profile.bio || `Les séances de ${profile.name || profile.slug} sur ${process.env.APP_NAME ?? 'Fonte'}.`);

    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} - ${app}</title>
<meta name="description" content="${description}"><meta name="robots" content="noindex">
<meta property="og:title" content="${name} sur ${app}"><meta property="og:description" content="${description}">
${url ? `<meta property="og:url" content="${url}"><meta property="og:image" content="${e(appUrl())}/icons/icon-512.png">` : ''}
<link rel="icon" href="/icons/favicon-32.png"><link rel="stylesheet" href="/css/mobile.css">
<style>
*{box-sizing:border-box}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
body{margin:0;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f4f5;color:#18181b;-webkit-font-smoothing:antialiased}
main{max-width:56rem;margin:0 auto;padding:24px 16px 48px}
.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px}
.brand{display:flex;align-items:center;gap:8px;color:inherit;text-decoration:none;font-weight:600}
.brand img{width:28px;height:28px;border-radius:8px}
.top a.join{font-size:14px;color:#52525b;text-decoration:none}.top a.join:hover{color:#18181b}
.who{display:flex;align-items:center;gap:20px;margin-bottom:24px}
.avatar{width:88px;height:88px;border-radius:50%;flex:none;object-fit:cover;background:#2563eb;color:#fff;display:grid;place-items:center;font-size:30px;font-weight:600;box-shadow:0 0 0 4px #fff,0 1px 3px rgba(0,0,0,.12)}
h1{margin:0;font-size:28px;line-height:1.2;font-weight:600;letter-spacing:-.01em}
.handle{margin:2px 0 0;color:#71717a;font:14px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.bio{margin:8px 0 0;color:#3f3f46;max-width:36rem;white-space:pre-line}
.meta{margin:4px 0 0;color:#71717a;font-size:13px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:12px}
.stat,.card{background:#fff;border:1px solid rgba(24,24,27,.08);border-radius:16px}
.stat{padding:16px 20px}.stat .label{font-size:13px;color:#71717a}
.stat .value{font-size:26px;font-weight:600;font-variant-numeric:tabular-nums;margin-top:4px;line-height:1.2}
.stat .note{font-size:12px;color:#71717a;margin-top:4px}
.card{padding:24px;margin-bottom:12px}
h2{margin:0;font-size:16px;font-weight:600}.sub{margin:2px 0 16px;color:#71717a;font-size:13px}
.lifts,.recent{list-style:none;margin:0;padding:0}
.lifts li,.recent li{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid rgba(24,24,27,.06)}
.lifts li:first-child,.recent li:first-child{border-top:0}
.rank{width:20px;color:#a1a1aa;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;text-align:right}
.what{flex:1;min-width:0;display:flex;flex-direction:column}.recent li{flex-direction:column;align-items:flex-start;gap:0}
.ex{font-weight:500}.set{font-size:13px;color:#71717a;font-variant-numeric:tabular-nums}
.e1rm{font:600 16px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.lifts li:first-child .e1rm{color:#2563eb}
.cta{margin-top:32px;padding:28px 24px;border-radius:16px;background:#18181b;color:#fafafa;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.cta h2{font-size:18px;color:#fff}.cta p{margin:4px 0 0;color:#a1a1aa;font-size:14px}
.cta a{display:inline-block;padding:12px 20px;border-radius:10px;background:#fafafa;color:#18181b;font-weight:600;text-decoration:none;white-space:nowrap}
.cta a:hover{background:#e4e4e7}
footer{margin-top:24px;text-align:center;font-size:12px;color:#a1a1aa}footer a{color:inherit}
${REPORT_STYLE}
@media (max-width:640px){.who{gap:16px}.avatar{width:72px;height:72px;font-size:24px}h1{font-size:24px}.card{padding:20px}}
@media (prefers-color-scheme:dark){
body{background:#09090b;color:#fafafa}.stat,.card{background:#18181b;border-color:rgba(250,250,250,.08)}
.avatar{box-shadow:0 0 0 4px #09090b}.bio{color:#d4d4d8}.top a.join{color:#a1a1aa}.top a.join:hover{color:#fafafa}
.lifts li,.recent li{border-color:rgba(250,250,250,.06)}.lifts li:first-child .e1rm{color:#60a5fa}
.cta{background:#fafafa;color:#18181b}.cta h2{color:#18181b}.cta p{color:#52525b}.cta a{background:#18181b;color:#fafafa}.cta a:hover{background:#27272a}}
</style></head><body><main>
<header class="top"><a class="brand" href="/app"><img src="/icons/icon-192.png" alt="">${app}</a><a class="join" href="/app/register">Créer mon compte</a></header>
<section class="who">
  ${avatarUrl ? `<img class="avatar" src="${e(avatarUrl)}" alt="">` : `<div class="avatar" aria-hidden="true">${initials}</div>`}
  <div><h1>${name}</h1><p class="handle">@${e(profile.slug)}</p>${profile.bio ? `<p class="bio">${e(profile.bio)}</p>` : ''}${since}</div>
</section>
${stats.length ? `<section class="stats">${stats.join('')}</section>` : ''}
${muscles}${lifts}${recent}${empty}
<section class="cta"><div><h2>Toi aussi, note tes séances</h2><p>${app} suit tes charges, tes records et tes muscles travaillés. C'est gratuit.</p></div><a href="/app/register">Créer mon profil</a></section>
<footer><a href="/mentions-legales">Mentions légales</a> · <a href="/confidentialite">Confidentialité</a> · <a href="/conditions">Conditions d'utilisation</a>
${profileReportForm(profile.slug)}</footer>
</main>
${data.muscles.length ? `<script type="module">
import mount from '/js/muscle-map.js';
mount({ host: document.getElementById('muscles'), props: { configuration: ${JSON.stringify({
        heading: 'Muscles travaillés',
        description: 'Séries de travail des 7 derniers jours, repère 10 à 20 par muscle',
        period: 'd7',
        periods: [],
        muscles: data.muscles,
    }).replace(/</g, '\\u003c')} }, utilities: {} });
</script>` : ''}
</body></html>`;
}

function stat(label: string, value: string, note: string): string {
    return `<div class="stat"><div class="label">${e(label)}</div><div class="value">${e(value)}</div><div class="note">${e(note)}</div></div>`;
}
