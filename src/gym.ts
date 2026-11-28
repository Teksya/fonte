// Shared vocabulary and training maths of the app.

export const MUSCLES: Record<string, string> = {
    pectoraux: 'Pectoraux',
    dos: 'Dos',
    epaules: 'Épaules',
    biceps: 'Biceps',
    triceps: 'Triceps',
    avant_bras: 'Avant-bras',
    quadriceps: 'Quadriceps',
    ischios: 'Ischio-jambiers',
    fessiers: 'Fessiers',
    mollets: 'Mollets',
    abdos: 'Abdominaux',
    lombaires: 'Lombaires',
    cardio: 'Cardio',
};
export const muscleOptions = Object.entries(MUSCLES) as [string, string][];

export const EQUIPMENT: Record<string, string> = {
    barre: 'Barre',
    halteres: 'Haltères',
    machine: 'Machine',
    poulie: 'Poulie',
    poids_du_corps: 'Poids du corps',
    kettlebell: 'Kettlebell',
    autre: 'Autre',
};
export const equipmentOptions = Object.entries(EQUIPMENT) as [string, string][];

/** How a set of the exercise is measured. */
export const KINDS: Record<string, string> = {
    weight: 'Charge × répétitions',
    bodyweight: 'Poids du corps (+ lest)',
    assisted: 'Assisté (charge soustraite)',
    time: 'Durée (secondes)',
};
export const kindOptions = Object.entries(KINDS) as [string, string][];

/** Estimated one-rep max (Epley). Only meaningful up to ~12 reps. */
export function e1rm(weight: number, reps: number): number {
    if (!(weight > 0) || !(reps > 0)) return 0;
    if (reps === 1) return weight;
    return Math.round(weight * (1 + Math.min(reps, 15) / 30) * 10) / 10;
}

export const round = (value: number, step = 0.5) => Math.round(value / step) * step;

export const kg = (value: number | null | undefined) =>
    value === null || value === undefined ? '—' : `${Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} kg`;

export const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

export const TIMEZONE = process.env.APP_TIMEZONE ?? 'Europe/Paris';

/** "12 nov." from a UTC `YYYY-MM-DD HH:MM:SS` database value. */
export const shortDate = (value: string) =>
    new Date(String(value).replace(' ', 'T') + 'Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: TIMEZONE });

/** Plates per side for a barbell load, or null when the load cannot be made with standard plates. */
export function plates(total: number, bar = 20): string | null {
    let side = (total - bar) / 2;
    if (side <= 0) return null;
    const out: number[] = [];
    for (const p of [25, 20, 15, 10, 5, 2.5, 1.25]) while (side >= p - 1e-9) { out.push(p); side -= p; }
    return side > 0.01 ? null : out.map((p) => String(p).replace('.', ',')).join(' + ');
}

/** Usual number of repetitions possible at a percentage of the 1RM (inverse of the Epley formula). */
export const repsAt = (percent: number) => (percent >= 100 ? 1 : Math.max(1, Math.round(30 * (100 / percent - 1))));
