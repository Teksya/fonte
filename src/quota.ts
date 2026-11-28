// Limits on the AI features: the Claude API is paid by the owner of the app, so each account gets a daily quota, and the
// whole app a daily token ceiling. Limits are set in .env; administrators have no personal quota (the global one applies).
import { uid } from './context.ts';
import { db } from './database.ts';
import { now, TIMEZONE } from './gym.ts';

export type AiKind = 'chat' | 'review' | 'weekly' | 'nutrition';

const env = (name: string, fallback: number) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
};

/** Current limits (read on each call, so a change in .env applies after a restart). */
export const limits = () => ({
    chat: env('AI_USER_DAILY_MESSAGES', 20),
    review: env('AI_USER_DAILY_REVIEWS', 3),
    weekly: env('AI_USER_WEEKLY_REVIEWS', 1),
    nutrition: env('AI_USER_DAILY_NUTRITION', 10),
    userTokens: env('AI_USER_DAILY_TOKENS', 300_000),
    totalTokens: env('AI_DAILY_TOKENS_TOTAL', 3_000_000),
});

export class AiLimitError extends Error {}

/** Start of today in the app's time zone, as a UTC database timestamp. */
function startOfToday(): string {
    const local = new Date().toLocaleString('sv-SE', { timeZone: TIMEZONE }).replace(' ', 'T');
    const offset = new Date(local + 'Z').getTime() - Date.now();
    const midnight = new Date(`${local.slice(0, 10)}T00:00:00Z`).getTime() - offset;
    return new Date(midnight).toISOString().slice(0, 19).replace('T', ' ');
}

const sevenDaysAgo = () => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ');

async function isAdmin(userId: number): Promise<boolean> {
    return (await db('users').where('id', userId).first('role'))?.role === 'admin';
}

/** Today's use of the current user (and of the whole app). */
export async function aiUsageToday(userId: number = uid()) {
    const since = startOfToday();
    const rows: { kind: string; n: number; tokens: number }[] = await db('ai_usage').where('user_id', userId).where('created_at', '>=', since)
        .groupBy('kind').select('kind', db.raw('count(*) as n'), db.raw('coalesce(sum(input_tokens + output_tokens), 0) as tokens'));
    const total = await db('ai_usage').where('created_at', '>=', since).select(db.raw('coalesce(sum(input_tokens + output_tokens), 0) as tokens')).first();
    const weekly = await db('ai_usage').where('user_id', userId).where('kind', 'weekly').where('created_at', '>=', sevenDaysAgo()).count({ n: '*' }).first();
    const count = (kind: string) => Number(rows.find((r) => r.kind === kind)?.n ?? 0);
    return {
        chat: count('chat'),
        review: count('review'),
        weekly: Number(weekly?.n ?? 0),
        nutrition: count('nutrition'),
        tokens: rows.reduce((sum, r) => sum + Number(r.tokens), 0),
        totalTokens: Number((total as any)?.tokens ?? 0),
        unlimited: await isAdmin(userId),
    };
}

/** Throws an AiLimitError with a message for the user when a call of this kind is not allowed now. */
export async function assertAiAllowed(kind: AiKind): Promise<void> {
    const max = limits();
    const used = await aiUsageToday();
    if (used.totalTokens >= max.totalTokens) {
        throw new AiLimitError('Le coach IA est en pause pour aujourd\'hui : la limite d\'utilisation de l\'application est atteinte. Il revient demain.');
    }
    if (used.unlimited) return;
    if (used.tokens >= max.userTokens) throw new AiLimitError('Tu as atteint ta limite IA du jour. Le coach revient demain.');
    if (kind === 'chat' && used.chat >= max.chat) throw new AiLimitError(`Tu as utilisé tes ${max.chat} messages au coach aujourd'hui. Il revient demain.`);
    if (kind === 'review' && used.review >= max.review) throw new AiLimitError(`Limite de ${max.review} bilans de séance par jour atteinte.`);
    if (kind === 'weekly' && used.weekly >= max.weekly) throw new AiLimitError('Le bilan de la semaine a déjà été fait.');
    if (kind === 'nutrition' && used.nutrition >= max.nutrition) throw new AiLimitError(`Limite de ${max.nutrition} demandes nutrition par jour atteinte. Elle revient demain.`);
}

/** Records a call and the tokens it used. */
export async function recordAiUsage(kind: AiKind, usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): Promise<void> {
    const input = Number(usage.input_tokens ?? 0) + Number(usage.cache_read_input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0);
    await db('ai_usage').insert({ user_id: uid(), kind, input_tokens: input, output_tokens: Number(usage.output_tokens ?? 0), created_at: now() });
}
