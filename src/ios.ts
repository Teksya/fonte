// The iPhone app: its sign-in (/ios/connexion hands a token to the app) and its JSON API under /api/ios (delta sync, AI
// settings, coach, meal estimate and meal plans, reviews, and the account pages of src/iosAccount.ts). Documented in
// docs/api-ios.md: keep both in step.
import Anthropic from '@anthropic-ai/sdk';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Panel } from '@navette-js/panels';
import { e } from '@navette-js/support';
import { aiRequestedAt, requestAiAccess } from './aiAccess.ts';
import { cancelCoachAction, runCoachAction } from './cleanup.ts';
import { actionsOf, askCoach, coachEnabled, modelName, resetConversation, reviewWorkout, takeFirstAsk, type CoachAction } from './coach.ts';
import { currentUserId, uid } from './context.ts';
import { db, mine } from './database.ts';
import { Diet, FoodBudget, Meal } from './enums.ts';
import { iosAccount } from './iosAccount.ts';
import { clearPlanJob, lastMealPlan, planDayTitle, planJob, savePlan, startMealPlan, type MealPlan } from './mealPlan.ts';
import { getNutritionPrefs, setNutritionPrefs, type NutritionPrefs } from './nutrition.ts';
import { estimateMeal, estimateMealPhoto, mealPhoto, UnreadablePhotoError, type EstimateItem } from './nutritionAi.ts';
import { today } from './protein.ts';
import { AiLimitError, aiUsageToday, assertAiAllowed, limits } from './quota.ts';
import { COACH_REASONS, reportCoachMessage, reportedCoachMessages } from './reports.ts';
import { parseReview, reviewMarkdown, workoutFacts } from './review.ts';
import { SUGGESTIONS } from './schemas/components/ChatThread.ts';
import { isAiAllowed, isAiEnabled, setAiEnabled } from './settings.ts';
import { isoTime, sync, uuidOf } from './sync.ts';
import { apiGuard, createToken, revokeToken, tokenOf } from './tokens.ts';
import { generateWeeklyReview } from './weekly.ts';

type Row = Record<string, any>;

// ---------- Sign-in of the app ----------

const RETURN_COOKIE = 'fonte_ios_connexion';

/** A small page of the site, for the cases where the app cannot get its token. */
function page(title: string, body: string, link: { url: string; label: string }): string {
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1.25rem;line-height:1.5;color:#111827}
h1{font-size:1.3rem}a{display:inline-block;margin-top:1rem;padding:.6rem 1.1rem;border-radius:999px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><h1>${e(title)}</h1><p>${e(body)}</p><a href="${e(link.url)}">${e(link.label)}</a></body></html>`;
}

/**
 * GET /ios/connexion, opened by the app in a browser sheet: signed in, the browser goes to `fonte://connexion?token=…`;
 * otherwise to the sign-in page, and back here once signed in (a short-lived cookie remembers it).
 */
export function iosConnect(panel: Panel): express.Router {
    const router = express.Router();
    const base = panel.getUrl().replace(/\/$/, '');

    // Back from the sign-in page: the panel opens its home page, which sends the browser on to the app.
    router.use((req, res, next) => {
        const asked = new RegExp(`(?:^|;\\s*)${RETURN_COOKIE}=1(?:;|$)`).test(req.get('cookie') ?? '');
        const document = (req.get('sec-fetch-dest') ?? 'document') === 'document' && Boolean(req.accepts('html'));
        if (!asked || req.method !== 'GET' || !document || currentUserId() === null || !(req.path === base || req.path.startsWith(`${base}/`))) { next(); return; }
        res.clearCookie(RETURN_COOKIE, { path: '/' }).redirect('/ios/connexion');
    });

    router.get('/ios/connexion', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const userId = currentUserId();
        if (userId === null) {
            res.cookie(RETURN_COOKIE, '1', { maxAge: 15 * 60_000, httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' }).redirect(panel.getLoginUrl());
            return;
        }
        res.clearCookie(RETURN_COOKIE, { path: '/' });
        const user = await db('users').where('id', userId).first('email_verified_at');
        if (!user?.email_verified_at) {
            res.status(403).type('html').send(page('Confirme d\'abord ton adresse', 'Ouvre le lien reçu par e-mail pour confirmer ton adresse, puis reviens dans l\'app et touche à nouveau « Se connecter ».', { url: base || '/', label: 'Ouvrir le site' }));
            return;
        }
        const token = await createToken(userId, 'iPhone');
        res.redirect(302, `fonte://connexion?token=${encodeURIComponent(token)}`);
    });
    return router;
}

// ---------- API ----------

export const iosApi = express.Router();
iosApi.use(apiGuard(currentUserId));
// The first sync sends the phone's whole history; an imported backup (50 Mo, in base64) needs more.
const json = express.json({ limit: '25mb' });
const importJson = express.json({ limit: '70mb' });
iosApi.use((req, res, next) => (req.path === '/data/import' ? importJson : json)(req, res, next));

/** An async route whose errors end as JSON. */
const route = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };
const fail = (res: Response, status: number, error: string, extra: Row = {}) => { res.status(status).json({ error, ...extra }); };

// ---------- Sync ----------

iosApi.post('/sync', route(async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await sync(req.body ?? {}));
}));

/** Signs the phone out: the token of this request stops working. */
iosApi.delete('/token', route(async (req, res) => {
    const token = tokenOf(req);
    if (token === null) { fail(res, 400, 'Cette requête n\'utilise pas de jeton.'); return; }
    await revokeToken(token);
    res.json({ ok: true });
}));

// ---------- AI: access, switch, quota ----------

/** The AI features the web refuses: not given to the account (403), switched off (403), not configured (403). */
function aiRefusal(needsKey = true): string | null {
    if (!isAiAllowed()) return 'Le coach IA n\'est pas encore ouvert pour ton compte. Demande l\'accès dans Réglages.';
    if (!isAiEnabled()) return 'Les fonctions IA sont désactivées dans tes réglages.';
    if (needsKey && !coachEnabled()) return 'Le coach IA n\'est pas configuré sur le serveur.';
    return null;
}
function gate(res: Response, needsKey = true): boolean {
    const refusal = aiRefusal(needsKey);
    if (refusal) fail(res, 403, refusal);
    return !refusal;
}

/** The answer for an AI call that failed: the quota (429), the API, or a message for the user. */
function aiFailure(res: Response, error: unknown, fallback: string, known: string[] = []): void {
    if (error instanceof AiLimitError) { fail(res, 429, error.message); return; }
    if (!(error instanceof Error && known.includes(error.message))) console.error('IA (iPhone) :', error);
    if (error instanceof Anthropic.RateLimitError) { fail(res, 429, 'Trop de requêtes : réessaie dans une minute.'); return; }
    if (error instanceof Anthropic.AuthenticationError) { fail(res, 502, 'Clé API Claude refusée : le coach est indisponible pour le moment.'); return; }
    if (error instanceof Anthropic.APIError) { fail(res, 502, `Erreur de l'API Claude (${error.status ?? 'réseau'}). Réessaie.`); return; }
    if (error instanceof Error && known.includes(error.message)) { fail(res, 422, error.message); return; }
    fail(res, 500, fallback);
}

async function aiState() {
    const used = await aiUsageToday();
    const max = limits();
    const requestedAt = await aiRequestedAt();
    const limit = (value: number) => (used.unlimited ? null : value);
    return {
        allowed: isAiAllowed(), enabled: isAiEnabled(), available: coachEnabled(),
        requested: Boolean(requestedAt), requestedAt: isoTime(requestedAt), model: modelName(), unlimited: used.unlimited,
        usage: {
            chat: { used: used.chat, limit: limit(max.chat) },
            review: { used: used.review, limit: limit(max.review) },
            weekly: { used: used.weekly, limit: limit(max.weekly) },
            nutrition: { used: used.nutrition, limit: limit(max.nutrition) },
        },
    };
}

iosApi.get('/ai', route(async (_req, res) => { res.json(await aiState()); }));

iosApi.put('/ai', route(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') { fail(res, 422, 'Indique enabled : true ou false.'); return; }
    await setAiEnabled(enabled);
    res.json(await aiState());
}));

iosApi.post('/ai/request', route(async (_req, res) => {
    const sent = await requestAiAccess();
    res.json({ ...(await aiState()), sent });
}));

// ---------- Coach ----------

/** A coach card waiting for the user's choice, as on the web chat (src/schemas/components/ChatThread.ts). */
const actionDto = (action: CoachAction) => ({
    id: action.id, label: action.title, summary: action.summary, status: action.status, result: action.result,
    danger: action.danger, added: action.added, confirmLabel: action.danger ? 'Supprimer' : 'Confirmer',
});

/** Messages of the conversation (all of them, or these ids), with what the coach did and its cards. */
async function coachMessages(ids?: number[]) {
    const query = mine('coach_messages').orderBy('id');
    if (ids) query.whereIn('id', ids);
    const rows: Row[] = await query;
    const actionQuery = mine('coach_actions').whereNotNull('message_id').select('id', 'message_id');
    if (ids) actionQuery.whereIn('message_id', ids);
    const actionRows: Row[] = await actionQuery;
    const reported = await reportedCoachMessages();
    const byMessage = new Map<number, ReturnType<typeof actionDto>[]>();
    for (const action of await actionsOf(actionRows.map((row) => row.id))) {
        const messageId = actionRows.find((row) => row.id === action.id)!.message_id;
        byMessage.set(messageId, [...(byMessage.get(messageId) ?? []), actionDto(action)]);
    }
    return rows.map((row) => {
        let did: string[] = [];
        try { did = row.events ? JSON.parse(row.events) : []; } catch { /* none */ }
        return { id: row.id, role: row.role === 'user' ? 'user' : 'assistant', text: row.content, createdAt: isoTime(row.created_at), actions: byMessage.get(row.id) ?? [], did, reported: reported.has(Number(row.id)) };
    });
}

iosApi.get('/coach', route(async (_req, res) => {
    const profile: Row[] = await mine('coach_profile').orderBy('key');
    const enabled = coachEnabled();
    res.json({
        enabled, model: modelName(),
        messages: await coachMessages(),
        profile: profile.length ? profile.map((row) => `${row.key} : ${row.value}`).join('\n') : null,
        profileItems: profile.map((row) => ({ key: row.key, value: row.value })),
        suggestions: SUGGESTIONS,
        // The message asked at the end of the onboarding: the app sends it right away, like a typed one (given once).
        firstAsk: enabled ? await takeFirstAsk() : null,
    });
}));

iosApi.post('/coach', route(async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 4000) : '';
    if (!message) { fail(res, 422, 'Message vide.'); return; }
    if (!gate(res)) return;
    try {
        await askCoach(message);
    } catch (error) {
        aiFailure(res, error, 'Le coach n\'a pas pu répondre. Réessaie.');
        return;
    }
    // The two messages just saved: the question and the answer.
    const ids = (await mine('coach_messages').orderBy('id', 'desc').limit(2).pluck('id')).map(Number);
    res.json({ messages: await coachMessages(ids) });
}));

iosApi.post('/coach/reset', route(async (_req, res) => {
    if (!gate(res, false)) return;
    await resetConversation();
    res.json({ ok: true });
}));

for (const decision of ['confirm', 'cancel'] as const) {
    iosApi.post(`/coach/actions/:id/${decision}`, route(async (req, res) => {
        if (!gate(res, false)) return;
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || !(await mine('coach_actions').where('id', id).first('id'))) { fail(res, 404, 'Action introuvable.'); return; }
        let outcome: { status: string; result: string };
        try {
            outcome = decision === 'confirm' ? await runCoachAction(id) : await cancelCoachAction(id);
        } catch (error) {
            console.error('Action du coach (iPhone) :', error);
            fail(res, 500, 'Échec : rien n\'a été modifié.', { ok: false, status: 'error', message: 'Échec : rien n\'a été modifié.' });
            return;
        }
        const [action] = await actionsOf([id]);
        res.json({ ok: outcome.status === (decision === 'confirm' ? 'done' : 'cancelled'), status: outcome.status, message: outcome.result, action: action ? actionDto(action) : null });
    }));
}

/** Reports an answer of the coach (src/reports.ts): open to every account, even with the AI switched off since. */
iosApi.post('/coach/messages/:id/report', route(async (req, res) => {
    const reason = req.body?.reason ?? 'autre';
    const text = req.body?.text ?? null;
    if (typeof reason !== 'string' || !Object.hasOwn(COACH_REASONS, reason)) { fail(res, 422, `Motif inconnu : ${Object.keys(COACH_REASONS).join(', ')}.`); return; }
    if (text !== null && typeof text !== 'string') { fail(res, 422, 'text doit être un texte.'); return; }
    if (!(await reportCoachMessage(Number(req.params.id), reason as keyof typeof COACH_REASONS, text))) { fail(res, 404, 'Message introuvable.'); return; }
    res.json({ ok: true });
}));

// ---------- Nutrition ----------

/** A food reference the phone understands: Ciqual as is, an own food by its uuid (`mine:<UUID>`); recipes stay on the site. */
async function phoneRefs(): Promise<(ref: string | null) => string | null> {
    const uuids = new Map<number, string>((await mine('my_foods').select('id', 'uuid')).map((row: Row) => [Number(row.id), String(row.uuid ?? '')]));
    return (ref) => {
        const [kind, id] = String(ref ?? '').split(':');
        if (kind === 'ciqual' && id) return `ciqual:${id}`;
        if (kind === 'mine' && uuids.get(Number(id))) return `mine:${uuids.get(Number(id))!.toUpperCase()}`;
        return null;
    };
}

const itemDto = (item: EstimateItem, ref: (ref: string | null) => string | null) => ({
    label: item.name, food: item.food, grams: item.grams, kcal: item.kcal, protein: item.protein, carbs: item.carbs, fat: item.fat,
    foodRef: ref(item.ref), source: item.source, confidence: item.confidence,
    // The line the web writes in the food log for this item.
    logLabel: `${item.name}, ${Math.round(item.grams)} g`.slice(0, 120),
});

iosApi.post('/nutrition/estimate', route(async (req, res) => {
    const text = String(req.body?.text ?? '').trim().slice(0, 600);
    let photo: ReturnType<typeof mealPhoto> = null;
    try { photo = req.body?.image ? mealPhoto(req.body.image, req.body?.imageType) : null; } catch (error) { fail(res, 413, (error as Error).message); return; }
    if (req.body?.image && !photo) { fail(res, 422, 'Photo illisible.'); return; }
    if (!text && !photo) { fail(res, 422, 'Décris ce que tu as mangé.'); return; }
    if (!gate(res)) return;
    try {
        const estimate = photo ? await estimateMealPhoto(photo, text) : await estimateMeal(text);
        const ref = await phoneRefs();
        res.json({
            label: estimate.label,
            items: estimate.items.map((item) => itemDto(item, ref)),
            total: { kcal: estimate.kcal, protein: estimate.protein, carbs: estimate.carbs, fat: estimate.fat },
            note: estimate.note,
        });
    } catch (error) {
        if (error instanceof UnreadablePhotoError) { fail(res, 422, error.message.slice(0, 200)); return; }
        aiFailure(res, error, 'L\'IA n\'a pas pu estimer ce repas. Réessaie dans un instant.', ['L\'IA n\'a reconnu aucun aliment.', 'L\'IA a renvoyé une réponse illisible.']);
    }
}));

const values = (v: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null }) => ({ kcal: v.kcal, protein: v.protein, carbs: v.carbs, fat: v.fat });

async function planDto(plan: MealPlan) {
    const ref = await phoneRefs();
    return {
        createdAt: isoTime(plan.created_at), summary: plan.summary, tips: plan.tips, options: plan.options,
        days: plan.days.map((day, d) => ({
            index: d, date: day.date, title: planDayTitle(day), training: day.training, total: values(day),
            meals: day.meals.map((meal, m) => ({
                index: m, meal: meal.meal, mealLabel: Meal.getLabel(meal.meal) ?? meal.meal, title: meal.title, minutes: meal.minutes, leftover: meal.leftover,
                logged: meal.logged, steps: meal.steps, total: values(meal), target: values(meal.target), items: meal.items.map((item) => itemDto(item, ref)),
            })),
        })),
        shopping: plan.shopping.map((item) => ({ label: item.name, grams: item.grams })),
    };
}

const choices = (values: string[], label: (value: string) => string | null | undefined) => values.map((value) => ({ value, label: label(value) ?? value }));

async function mealPlanState() {
    const job = await planJob();
    const plan = await lastMealPlan();
    const prefs = await getNutritionPrefs();
    return {
        status: job?.status === 'running' ? 'running' : job?.status === 'error' ? 'failed' : plan ? 'ready' : 'none',
        error: job?.status === 'error' ? job.message ?? 'Réessaie dans un instant.' : null,
        startedAt: job ? isoTime(job.started_at) : null,
        plan: plan ? await planDto(plan) : null,
        // The form of the web (Nutrition page, « Préparer mes repas »): its defaults and its choices.
        defaults: { start: today(), days: 1, meals: Meal.values(), eaten: true, batch: false, note: null, diet: prefs.diet, meals_per_day: prefs.meals_per_day, allergies: prefs.allergies, dislikes: prefs.dislikes, budget: prefs.budget, cook_minutes: prefs.cook_minutes },
        choices: {
            days: [1, 2, 3, 5, 7], meals: choices(Meal.values(), (v) => Meal.getLabel(v)), diet: choices(Diet.values(), (v) => Diet.getLabel(v)),
            meals_per_day: [2, 3, 4, 5, 6], budget: choices(FoodBudget.values(), (v) => FoodBudget.getLabel(v)), cook_minutes: [10, 20, 30, 45, 60],
        },
    };
}

iosApi.get('/meal-plan', route(async (_req, res) => { res.json(await mealPlanState()); }));

iosApi.post('/meal-plan', route(async (req, res) => {
    if (!gate(res)) return;
    try { await assertAiAllowed('nutrition'); } catch (error) { aiFailure(res, error, 'Réessaie dans un instant.'); return; }
    const body: Row = req.body ?? {};
    // Preferences of the form, saved like on the web (only those sent).
    const change: Partial<NutritionPrefs> = {};
    if (Diet.values().includes(body.diet)) change.diet = body.diet;
    if (FoodBudget.values().includes(body.budget)) change.budget = body.budget;
    if (body.meals_per_day !== undefined) change.meals_per_day = Number(body.meals_per_day);
    if (body.cook_minutes !== undefined) change.cook_minutes = Number(body.cook_minutes);
    if (typeof body.allergies === 'string') change.allergies = body.allergies;
    if (typeof body.dislikes === 'string') change.dislikes = body.dislikes;
    if (Object.keys(change).length) await setNutritionPrefs(change);
    const started = await startMealPlan({
        start: String(body.start ?? '').slice(0, 10), days: Number(body.days), meals: Array.isArray(body.meals) ? body.meals.map(String) : [],
        eaten: body.eaten !== false, batch: body.batch === true, note: typeof body.note === 'string' ? body.note : null,
    });
    if (!started) { fail(res, 409, 'Des repas sont déjà en préparation. Attends qu\'ils soient prêts avant d\'en demander d\'autres.', await mealPlanState()); return; }
    res.status(202).json(await mealPlanState());
}));

/** Removes the plan and a failed preparation (status « none »). */
iosApi.delete('/meal-plan', route(async (_req, res) => {
    if ((await planJob())?.status === 'running') { fail(res, 409, 'Des repas sont en préparation : attends qu\'ils soient prêts.', await mealPlanState()); return; }
    await clearPlanJob();
    await db('user_settings').where({ user_id: uid(), key: 'meal_plan' }).delete();
    res.json(await mealPlanState());
}));

/** Marks a planned meal as added to the food log (the phone logs it itself; its entries come with the sync). */
iosApi.post('/meal-plan/logged', route(async (req, res) => {
    const plan = await lastMealPlan();
    const meal = plan?.days[Number(req.body?.day)]?.meals[Number(req.body?.meal)];
    if (!plan || !meal) { fail(res, 404, 'Ce repas n\'est plus dans ton plan.'); return; }
    meal.logged = true;
    await savePlan(plan);
    res.json(await mealPlanState());
}));

// ---------- Reviews ----------

/** A saved review: Markdown (as in the chat) and its structured form (null for an older Markdown review). */
const reviewDto = (saved: string) => ({ text: reviewMarkdown(saved), review: parseReview(saved) });

async function finishedWorkout(req: Request, res: Response): Promise<Row | null> {
    const uuid = uuidOf(req.params.uuid);
    const workout = uuid ? await mine('workouts').where('uuid', uuid).whereNotNull('ended_at').first('id', 'ai_summary') : null;
    if (!workout) fail(res, 404, 'Séance introuvable sur le site : synchronise d\'abord.');
    return workout ?? null;
}

iosApi.get('/workouts/:uuid/review', route(async (req, res) => {
    const workout = await finishedWorkout(req, res);
    if (!workout) return;
    res.json({ ...(workout.ai_summary ? reviewDto(workout.ai_summary) : { text: null, review: null }), facts: await workoutFacts(workout.id) });
}));

iosApi.post('/workouts/:uuid/review', route(async (req, res) => {
    if (!gate(res)) return;
    const workout = await finishedWorkout(req, res);
    if (!workout) return;
    try {
        const saved = await reviewWorkout(workout.id);
        res.json({ ...reviewDto(saved), facts: await workoutFacts(workout.id) });
    } catch (error) {
        aiFailure(res, error, 'Le coach n\'a pas pu faire le bilan. Réessaie dans un instant.', ['Le coach a renvoyé un bilan illisible.']);
    }
}));

async function latestWeekly() {
    const row = await mine('weekly_reviews').orderBy('week_start', 'desc').first('week_start', 'content', 'created_at');
    return row ? { ...reviewDto(row.content), createdAt: isoTime(row.created_at), weekStart: String(row.week_start).slice(0, 10) } : null;
}

iosApi.get('/weekly-review', route(async (_req, res) => { res.json(await latestWeekly()); }));

iosApi.post('/weekly-review', route(async (_req, res) => {
    if (!gate(res)) return;
    try {
        await generateWeeklyReview();
        res.json(await latestWeekly());
    } catch (error) {
        aiFailure(res, error, 'Le coach n\'a pas pu écrire le bilan. Réessaie dans un instant.', ['Le coach a renvoyé un bilan illisible.']);
    }
}));

// ---------- Account: public profile, settings, deletion, my data (src/iosAccount.ts) ----------

iosApi.use(iosAccount);

// ---------- Errors ----------

iosApi.use((_req: Request, res: Response) => { fail(res, 404, 'Adresse inconnue.'); });
iosApi.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (error?.type === 'entity.parse.failed') { fail(res, 400, 'JSON illisible.'); return; }
    if (error?.type === 'entity.too.large') { fail(res, 413, 'Envoi trop gros.'); return; }
    console.error('API iPhone :', error);
    if (!res.headersSent) fail(res, 500, 'Erreur du serveur. Réessaie dans un instant.');
});
