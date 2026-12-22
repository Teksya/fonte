// Reports of objectionable content (App Store guideline 1.2, and its rules on generated content): anyone can report a
// public profile from its page (/u/<pseudo>), and an account can report an answer of the AI coach (iPhone app, web chat).
// Each report notifies the administrators (bell); they handle it on the Signalements page (src/app/resources/
// ReportResource.ts): marked as handled, and for a profile, the profile can be hidden. The terms of use promise an answer
// within 24 hours.
import express, { type Request, type Response } from 'express';
import { Notification } from '@navette-js/panels';
import { e } from '@navette-js/support/ui';
import { notificationStore } from './aiAccess.ts';
import { currentUserId, uid } from './context.ts';
import { db, mine } from './database.ts';
import { now } from './gym.ts';
import { getPublicProfile, savePublicProfile, userOfSlug } from './publicProfile.ts';

export const ReportKind = { profile: 'Profil public', coach: 'Réponse du coach' } as const;
export type ReportKindKey = keyof typeof ReportKind;

/** Reasons of a profile report (the form of the public page). */
export const PROFILE_REASONS = {
    choquant: 'Contenu choquant',
    usurpation: 'Usurpation d\'identité',
    spam: 'Spam',
    autre: 'Autre',
} as const;
/** Reasons of a coach report. */
export const COACH_REASONS = {
    choquant: 'Contenu choquant',
    dangereux: 'Conseil dangereux ou faux',
    autre: 'Autre',
} as const;
export const REASONS: Record<string, string> = { ...PROFILE_REASONS, ...COACH_REASONS };

export const ReportStatus = { open: 'À traiter', done: 'Traité' } as const;

export const TEXT_MAX = 500;

/** Whether this account is an administrator (the user object of the panel does not carry the role). */
export async function isAdminUser(user: any): Promise<boolean> {
    return Boolean(user?.id) && (await db('users').where('id', user.id).first('role'))?.role === 'admin';
}

type NewReport = {
    kind: ReportKindKey;
    targetUserId: number;
    /** The pseudo of the profile, or the id of the coach message. */
    target: string;
    reason: string;
    text?: string | null;
    /** A copy of what was reported, kept even if it is changed or deleted afterwards. */
    snapshot?: string | null;
    reporterId?: number | null;
};

/** Stores a report and notifies every administrator. Returns its id. */
export async function createReport(report: NewReport): Promise<number> {
    const text = (report.text ?? '').trim().slice(0, TEXT_MAX) || null;
    const [id] = await db('reports').insert({
        kind: report.kind,
        target_user_id: report.targetUserId,
        target: report.target,
        reason: report.reason,
        text,
        snapshot: report.snapshot ? report.snapshot.slice(0, 4000) : null,
        reporter_user_id: report.reporterId ?? null,
        status: 'open',
        created_at: now(),
    });
    const what = report.kind === 'profile' ? `Profil public @${report.target}` : 'Réponse du coach IA';
    const admins: number[] = await db('users').where('role', 'admin').pluck('id');
    for (const admin of admins) {
        await Notification.make().warning().title('Nouveau signalement').icon('o-flag')
            .body(`${what} : ${REASONS[report.reason] ?? report.reason}.${text ? ` « ${text.slice(0, 140)} »` : ''} À traiter sous 24 h.`)
            .actions([{ label: 'Voir les signalements', url: '/app/signalements', button: true, markAsRead: true }])
            .sendToDatabase(notificationStore, admin);
    }
    return Number(typeof id === 'object' ? (id as any).id : id);
}

/**
 * Reports an answer of the coach by its own account (iPhone app, web chat). False when the current account has no such
 * answer. The same answer reported again while the first report is open makes no new one.
 */
export async function reportCoachMessage(messageId: number, reason: keyof typeof COACH_REASONS, text: string | null): Promise<boolean> {
    const message = Number.isInteger(messageId) ? await mine('coach_messages').where({ id: messageId, role: 'assistant' }).first('content') : null;
    if (!message) return false;
    const target = String(messageId);
    if (await db('reports').where({ kind: 'coach', target_user_id: uid(), target, status: 'open' }).first('id')) return true;
    await createReport({ kind: 'coach', targetUserId: uid(), target, reason, text, snapshot: String(message.content ?? ''), reporterId: uid() });
    return true;
}

/** Ids of the coach answers of the current account with an open report. */
export async function reportedCoachMessages(): Promise<Set<number>> {
    return new Set((await db('reports').where({ kind: 'coach', target_user_id: uid(), status: 'open' }).pluck('target')).map(Number));
}

/** Marks a report as handled. */
export async function closeReport(id: number): Promise<void> {
    await db('reports').where('id', id).update({ status: 'done', handled_at: now() });
}

/**
 * Hides a reported profile: the page /u/<pseudo> stops answering. The account can switch it on again from its Profil
 * public page; the administrators see it in the list of reports if it is reported again.
 */
export async function hideProfile(userId: number): Promise<boolean> {
    const profile = await getPublicProfile(userId);
    if (!profile.enabled) return false;
    await savePublicProfile(userId, { ...profile, enabled: false });
    console.log(`Profil public masqué par un administrateur : @${profile.slug} (compte ${userId})`);
    await Notification.make().warning().title('Ton profil public a été masqué')
        .body('Il a été signalé et ne respecte pas les conditions d\'utilisation. Corrige-le avant de le rendre de nouveau public.')
        .actions([{ label: 'Voir mon profil public', url: '/app/profil-public', button: true, markAsRead: true }])
        .sendToDatabase(notificationStore, userId);
    return true;
}

/** Reports of the same visitor (by IP address) in the last hour: past this number, refused. Kept in memory only. */
export const REPORTS_PER_HOUR = 5;
const recent = new Map<string, number[]>();

/** Whether this address may send one more report now (and counts it). */
export function allowReport(key: string, at = Date.now()): boolean {
    const hour = at - 3600_000;
    const times = (recent.get(key) ?? []).filter((time) => time > hour);
    if (recent.size > 10_000) for (const [other, list] of recent) if (!list.some((time) => time > hour)) recent.delete(other);
    if (times.length >= REPORTS_PER_HOUR) { recent.set(key, times); return false; }
    times.push(at);
    recent.set(key, times);
    return true;
}

/** Forgets the counts (tests). */
export function resetReportLimits(): void {
    recent.clear();
}

/** The report form of a public page: a discreet link at the bottom that opens it (no JavaScript). */
export function profileReportForm(slug: string): string {
    const options = Object.entries(PROFILE_REASONS).map(([key, label]) => `<label><input type="radio" name="reason" value="${key}"${key === 'choquant' ? ' required' : ''}> ${e(label)}</label>`).join('');
    return `<details class="report"><summary>Signaler ce profil</summary>
<form method="post" action="/u/${e(slug)}/signaler">
  <p>Ce profil ne respecte pas les <a href="/conditions">conditions d'utilisation</a> ? Dis-nous pourquoi : un administrateur le vérifie sous 24 h.</p>
  <fieldset><legend>Motif</legend>${options}</fieldset>
  <label class="field">Précisions (facultatif)<textarea name="text" maxlength="${TEXT_MAX}" rows="3"></textarea></label>
  <div class="hp" aria-hidden="true"><label>Ne pas remplir<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
  <button type="submit">Envoyer le signalement</button>
</form></details>`;
}

/** Styles of the form, added to the public page. */
export const REPORT_STYLE = `
.report{margin-top:16px;text-align:center;font-size:12px;color:#a1a1aa}.report summary{cursor:pointer;list-style:none;display:inline}
.report summary::-webkit-details-marker{display:none}.report summary:hover{color:#52525b;text-decoration:underline}
.report form{margin:12px auto 0;max-width:28rem;text-align:left;font-size:14px;color:#3f3f46;background:#fff;border:1px solid rgba(24,24,27,.08);border-radius:16px;padding:16px 20px}
.report p{margin:0 0 12px}.report fieldset{border:0;padding:0;margin:0 0 12px;display:grid;gap:6px}.report legend{font-weight:600;margin-bottom:6px}
.report .field{display:grid;gap:4px;margin-bottom:12px}.report textarea{font:inherit;padding:8px;border-radius:8px;border:1px solid #d4d4d8;background:inherit;color:inherit;resize:vertical}
.report .hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.report button{font-weight:600;padding:8px 16px;border-radius:10px;background:#18181b;color:#fafafa}
@media (prefers-color-scheme:dark){.report form{background:#18181b;color:#d4d4d8;border-color:rgba(250,250,250,.08)}.report textarea{border-color:#3f3f46}.report button{background:#fafafa;color:#18181b}.report summary:hover{color:#d4d4d8}}`;

function answerPage(title: string, body: string, slug: string): string {
    const app = e(process.env.APP_NAME ?? 'Fonte');
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} - ${app}</title><meta name="robots" content="noindex"><link rel="icon" href="/icons/favicon-32.png">
<style>body{margin:0;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f4f5;color:#18181b}
main{max-width:28rem;margin:4rem auto;padding:0 1.25rem}h1{font-size:1.3rem;font-weight:600}
a{display:inline-block;margin-top:1rem;padding:.6rem 1.1rem;border-radius:10px;background:#18181b;color:#fafafa;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}a{background:#fafafa;color:#18181b}}</style></head>
<body><main><h1>${e(title)}</h1><p>${e(body)}</p><a href="/u/${e(slug)}">Revenir au profil</a></main></body></html>`;
}

/** POST /u/<pseudo>/signaler: the form of the public page, without an account. */
export const reportRoutes = express.Router();
reportRoutes.post('/u/:slug/signaler', express.urlencoded({ extended: false, limit: '16kb' }), async (req: Request, res: Response, next) => {
    try {
        const slug = String(req.params.slug).toLowerCase();
        const userId = await userOfSlug(slug);
        if (userId === null || !(await getPublicProfile(userId)).enabled) { next(); return; }
        res.set('Cache-Control', 'no-store').type('html');
        const thanks = () => res.send(answerPage('Merci, ton signalement est envoyé', 'Un administrateur vérifie ce profil sous 24 heures et le masque s\'il ne respecte pas les conditions d\'utilisation.', slug));
        // A robot fills every field: it gets the same answer, and nothing is stored.
        if (String(req.body?.website ?? '').trim()) { thanks(); return; }
        const reason = String(req.body?.reason ?? '');
        if (!Object.hasOwn(PROFILE_REASONS, reason)) {
            res.status(422).send(answerPage('Choisis un motif', 'Le signalement n\'est pas parti : choisis le motif qui correspond, puis envoie à nouveau.', slug));
            return;
        }
        if (!allowReport(`ip:${req.ip ?? 'inconnue'}`)) {
            res.status(429).send(answerPage('Trop de signalements', 'Tu as envoyé beaucoup de signalements en peu de temps. Réessaie dans une heure.', slug));
            return;
        }
        const profile = await getPublicProfile(userId);
        await createReport({
            kind: 'profile', targetUserId: userId, target: profile.slug, reason,
            text: typeof req.body?.text === 'string' ? req.body.text : null,
            snapshot: [profile.name, profile.bio].filter(Boolean).join('\n'),
            reporterId: currentUserId(),
        });
        thanks();
    } catch (error) {
        next(error);
    }
});
