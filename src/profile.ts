// Account profile filled by the onboarding (first name, sex, age, height, goal, level, equipment…): kept as one JSON
// setting, copied into the coach's profile, and used to suggest a program (the protein goal is computed from it).
import { db, mine } from './database.ts';
import { uid } from './context.ts';
import { CoachTone, Goal, GymAccess, Level, Muscle, Sex, Weekday } from './enums.ts';
import { now } from './gym.ts';
import { installProgram, type ProgramKind } from './programs.ts';
import { today } from './protein.ts';
import { getSchedule, setAiEnabled, setSchedule } from './settings.ts';

export type Profile = {
    first_name: string; sex: string | null; birth_year: number | null; height_cm: number | null;
    goal: string | null; level: string | null; access: string | null; injuries: string | null;
};
export type OnboardingInput = Partial<Profile> & {
    weight_kg?: number | null; days?: string[]; time?: string | null; duration?: number | null; program?: string | null; ai_enabled?: boolean;
    /** Coach set-up (only kept when the AI is on): tone, priority muscles, free notes. */
    coach_tone?: string | null; coach_focus?: string[] | null; coach_notes?: string | null;
};

const setting = async (key: string) => (await db('user_settings').where({ user_id: uid(), key }).first('value'))?.value as string | undefined;
const saveSetting = (key: string, value: string) => db('user_settings').insert({ user_id: uid(), key, value }).onConflict(['user_id', 'key']).merge();

export async function getProfile(): Promise<Profile | null> {
    try { const raw = await setting('profile'); return raw ? JSON.parse(raw) as Profile : null; } catch { return null; }
}

/** A brand-new account: no onboarding done, no workout, no routine, nothing told to the coach. */
export async function needsOnboarding(): Promise<boolean> {
    if (await setting('onboarded')) return false;
    for (const table of ['workouts', 'routines', 'coach_profile'] as const) if (await mine(table).first()) return false;
    return true;
}

export const skipOnboarding = () => saveSetting('onboarded', '1');

/** The program that fits the answers best (the user can pick another one, or none). */
export function recommendProgram(input: { level?: string | null; access?: string | null; goal?: string | null; days?: number }): ProgramKind {
    const days = input.days || 3;
    if (input.access === 'corps') return 'full_body_maison';
    if (input.level === 'debutant' || input.goal === 'reprise' || input.access === 'halteres') return 'full_body_debutant';
    if (input.goal === 'force' && days <= 3) return 'force_5x5';
    if (days >= 5) return 'ppl';
    if (days === 4) return 'haut_bas';
    return 'ppl';
}

const number = (value: unknown, min: number, max: number) => {
    const n = Number(String(value ?? '').replace(',', '.'));
    return value !== null && value !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const oneOf = (list: { has(value: string): boolean }, value: unknown) => (typeof value === 'string' && list.has(value) ? value : null);

/** Saves the onboarding: profile, name, first weight, schedule, coach profile, and the chosen program. */
export async function completeOnboarding(input: OnboardingInput): Promise<{ program: string[] }> {
    const year = new Date().getFullYear();
    const profile: Profile = {
        first_name: String(input.first_name ?? '').trim().slice(0, 60),
        sex: oneOf(Sex, input.sex), birth_year: number(input.birth_year, year - 100, year - 10), height_cm: number(input.height_cm, 100, 250),
        goal: oneOf(Goal, input.goal), level: oneOf(Level, input.level), access: oneOf(GymAccess, input.access),
        injuries: input.injuries ? String(input.injuries).trim().slice(0, 500) : null,
    };
    if (!profile.first_name) throw new Error('Indique ton prénom.');
    await saveSetting('profile', JSON.stringify(profile));
    await db('users').where('id', uid()).update({ name: profile.first_name });

    const weight = number(input.weight_kg, 25, 350);
    if (weight !== null && !(await mine('body_metrics').where('date', today()).first('id'))) {
        await mine('body_metrics').insert({ date: today(), weight_kg: weight, created_at: now(), updated_at: now() });
    }
    const days = (input.days ?? []).filter((day) => Weekday.has(day));
    const schedule = getSchedule();
    await setSchedule({ days, time: input.time ? String(input.time).slice(0, 5) : schedule.time, duration: number(input.duration, 15, 240) ?? schedule.duration });
    // Protein is not saved: it is computed from the last weight and the goal (src/protein.ts), so it follows the weight.
    if (typeof input.ai_enabled === 'boolean') await setAiEnabled(input.ai_enabled);

    // What the coach knows about the athlete (it can still change these while talking).
    const facts: Record<string, string | null> = {
        'prénom': profile.first_name,
        sexe: profile.sex && profile.sex !== 'autre' ? Sex.getLabel(profile.sex) ?? null : null,
        'année de naissance': profile.birth_year ? `${profile.birth_year} (${year - profile.birth_year} ans en ${year})` : null,
        taille: profile.height_cm ? `${profile.height_cm} cm` : null,
        objectif: profile.goal ? Goal.getLabel(profile.goal) ?? null : null,
        niveau: profile.level ? Level.getLabel(profile.level) ?? null : null,
        'matériel': profile.access ? GymAccess.getLabel(profile.access) ?? null : null,
        'jours disponibles': days.length ? days.map((day) => Weekday.getLabel(day)).join(', ') : null,
        blessures: profile.injuries,
    };
    if (input.ai_enabled !== false) {
        const tone = oneOf(CoachTone, input.coach_tone);
        const focus = (input.coach_focus ?? []).filter((key) => Muscle.has(key) && key !== 'cardio' && key !== 'autre').slice(0, 4);
        facts['ton souhaité'] = tone ? `${CoachTone.getLabel(tone)} : ${CoachTone.getDescription(tone)}` : null;
        facts['muscles prioritaires'] = focus.length ? focus.map((key) => Muscle.getLabel(key)).join(', ') : null;
        facts['préférences'] = input.coach_notes ? String(input.coach_notes).trim().slice(0, 500) || null : null;
    }
    for (const [key, value] of Object.entries(facts)) {
        if (value) await mine('coach_profile').insert({ key, value, updated_at: now() }).onConflict(['user_id', 'key']).merge();
        else await mine('coach_profile').where('key', key).delete();
    }
    let program: string[] = [];
    if (input.program && input.program !== 'aucun') program = (await installProgram(input.program as ProgramKind, false)).routines;
    await skipOnboarding();
    return { program };
}
