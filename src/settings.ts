// Preferences of each account, kept in the database and cached in memory (read on every render).
import { randomBytes } from 'node:crypto';
import { currentUserId, uid } from './context.ts';
import { db } from './database.ts';

export type Schedule = { days: string[]; time: string; duration: number };
type Prefs = { aiAllowed: boolean; aiEnabled: boolean; schedule: Schedule; calendarToken: string; dashboard: string };

const DEFAULTS = (): Prefs => ({ aiAllowed: false, aiEnabled: true, schedule: { days: [], time: '18:00', duration: 75 }, calendarToken: '', dashboard: '' });
const cache = new Map<number, Prefs>();

const save = (userId: number, key: string, value: string) =>
    db('user_settings').insert({ user_id: userId, key, value }).onConflict(['user_id', 'key']).merge();

/** Loads a user's preferences into the cache (the HTTP middleware calls it on each request; cheap once loaded). */
export async function loadSettings(userId: number | null = currentUserId(), force = false): Promise<void> {
    if (userId === null) return;
    if (!force && cache.has(userId)) { cache.get(userId)!.aiAllowed = await aiAllowedFor(userId); return; }
    const rows: { key: string; value: string }[] = await db('user_settings').where('user_id', userId).select('key', 'value');
    const get = (key: string) => rows.find((row) => row.key === key)?.value;
    const prefs = DEFAULTS();
    prefs.aiEnabled = get('ai_enabled') !== '0';
    prefs.aiAllowed = await aiAllowedFor(userId);
    try { prefs.schedule = { ...prefs.schedule, ...JSON.parse(get('schedule') ?? '{}') }; } catch { /* keep the default */ }
    prefs.calendarToken = get('calendar_token') ?? '';
    prefs.dashboard = get('dashboard') ?? '';
    cache.set(userId, prefs);
    if (!prefs.calendarToken) await regenerateCalendarToken(userId);
}

const prefs = (): Prefs => {
    const userId = currentUserId();
    return (userId !== null && cache.get(userId)) || DEFAULTS();
};

/** The AI runs on the owner's API key: administrators always have it, other accounts once an administrator allows it. */
async function aiAllowedFor(userId: number): Promise<boolean> {
    const user = await db('users').where('id', userId).first('role', 'ai_allowed');
    return user?.role === 'admin' || Boolean(user?.ai_allowed);
}

/** Drops a deleted account from the cache. */
export function forgetSettings(userId: number): void {
    cache.delete(userId);
}

/** Whether an administrator gave the current account access to the AI. */
export const isAiAllowed = () => prefs().aiAllowed;

/** Whether the AI features are switched on for the current user (coach, reviews, weekly review). */
export const isAiEnabled = () => prefs().aiEnabled;

export async function setAiEnabled(value: boolean): Promise<void> {
    const userId = uid();
    await loadSettings(userId);
    await save(userId, 'ai_enabled', value ? '1' : '0');
    cache.get(userId)!.aiEnabled = value;
}

/** Training days (mo…su), start time (HH:MM, local) and planned duration (minutes). */
export const getSchedule = (): Schedule => ({ ...prefs().schedule, days: [...prefs().schedule.days] });

export async function setSchedule(value: Partial<Schedule>): Promise<void> {
    const userId = uid();
    await loadSettings(userId);
    const current = cache.get(userId)!.schedule;
    const time = /^\d{2}:\d{2}/.test(String(value.time ?? '')) ? String(value.time).slice(0, 5) : current.time;
    const duration = Math.min(240, Math.max(15, Math.round(Number(value.duration ?? current.duration)) || current.duration));
    const days = Array.isArray(value.days) ? value.days.map(String) : current.days;
    const schedule = { days, time, duration };
    await save(userId, 'schedule', JSON.stringify(schedule));
    cache.get(userId)!.schedule = schedule;
}

/** Saved dashboard layout (JSON, see src/layout.ts) of the current user, or of a user whose settings are loaded. */
export const getDashboardRaw = (userId?: number) => (userId === undefined ? prefs() : cache.get(userId) ?? DEFAULTS()).dashboard;

export async function setDashboardRaw(value: string): Promise<void> {
    const userId = uid();
    await loadSettings(userId);
    await save(userId, 'dashboard', value);
    cache.get(userId)!.dashboard = value;
}

/** Secret part of the current user's calendar subscription link. */
export const getCalendarToken = () => prefs().calendarToken;

export async function regenerateCalendarToken(userId: number = uid()): Promise<string> {
    const token = randomBytes(18).toString('base64url');
    await save(userId, 'calendar_token', token);
    const entry = cache.get(userId);
    if (entry) entry.calendarToken = token;
    return token;
}

/** The account a calendar link belongs to, or null. */
export async function userOfCalendarToken(token: string): Promise<number | null> {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
    const row = await db('user_settings').join('users', 'users.id', 'user_settings.user_id').whereNull('users.suspended_at')
        .where({ 'user_settings.key': 'calendar_token', 'user_settings.value': token }).first('user_settings.user_id');
    return row?.user_id ?? null;
}
