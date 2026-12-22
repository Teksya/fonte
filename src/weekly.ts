// Weekly review: written by the coach every Sunday from 18:00 (local time), shown in the chat and on the dashboard.
import { coachEnabled, writeWeeklyReview } from './coach.ts';
import { reviewMarkdown } from './review.ts';
import { db, mine, own } from './database.ts';
import { now, TIMEZONE } from './gym.ts';
import { withUser } from './context.ts';
import { loadSettings } from './settings.ts';

/** Local date parts in the app's time zone. */
function local(date = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short', hour12: false })
        .formatToParts(date).map((p) => [p.type, p.value]));
    return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: parts.weekday as string };
}

const shiftDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Monday of the week whose review is due: this week from Sunday 18:00, otherwise last week. */
export function dueWeekStart(date = new Date()): string {
    const { day, hour, weekday } = local(date);
    const index = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
    const monday = shiftDays(day, -index);
    return weekday === 'Sun' && hour >= 18 ? monday : shiftDays(monday, -7);
}

export async function latestReview(): Promise<{ week_start: string; content: string } | undefined> {
    return mine('weekly_reviews').orderBy('week_start', 'desc').first('week_start', 'content');
}

/** Writes the review of a week (replacing an existing one), and posts it in the coach chat. */
export async function generateWeeklyReview(weekStart = dueWeekStart()): Promise<string> {
    const content = await writeWeeklyReview(weekStart, shiftDays(weekStart, 7));
    await mine('weekly_reviews').insert({ week_start: weekStart, content, created_at: now() }).onConflict(['user_id', 'week_start']).merge();
    await mine('coach_messages').insert({ role: 'assistant', content: `### Bilan de la semaine du ${weekStart.split('-').reverse().join('/')}\n\n${reviewMarkdown(content)}`, created_at: now() });
    return content;
}

let running = false;

/** Called every 30 minutes: for each account, writes the due review once, if there was at least one workout that week. */
export async function maybeWeeklyReviews(): Promise<void> {
    if (running) return;
    running = true;
    try {
        for (const userId of (await db('users').whereNull('suspended_at').pluck('id')).map(Number)) {
            await withUser(userId, async () => { await loadSettings(userId); await maybeWeeklyReview(); });
        }
    } finally { running = false; }
}

async function maybeWeeklyReview(): Promise<void> {
    if (!coachEnabled()) return;
    const weekStart = dueWeekStart();
    if (await mine('weekly_reviews').where('week_start', weekStart).first('id')) return;
    const workouts = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at')
        .where('started_at', '>=', `${shiftDays(weekStart, -1)} 22:00:00`).where('started_at', '<', `${shiftDays(weekStart, 7)} 00:00:00`).count({ n: '*' }).first();
    if (!Number(workouts?.n)) return;
    try { await generateWeeklyReview(weekStart); } catch (error) { console.error('Bilan de la semaine impossible :', error); }
}

export function scheduleWeeklyReviews(): void {
    setTimeout(() => void maybeWeeklyReviews(), 15_000);
    setInterval(() => void maybeWeeklyReviews(), 30 * 60_000).unref();
}
