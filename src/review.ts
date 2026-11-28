// Coach reviews (after a workout, at the end of the week) as structured data instead of a block of text: a verdict,
// what moved exercise by exercise, one point of attention, the loads to aim for. Shown with Navette's callout and badge
// components; older reviews, saved as Markdown, are still shown as text.
import { markdownToHtml, sanitizeHtml } from '@navette-js/support';
import { e, ui } from '@navette-js/support/ui';
import { mine } from './database.ts';

export type Trend = 'up' | 'flat' | 'down';
export type Review = {
    verdict: 'progres' | 'stable' | 'recul';
    headline: string;
    highlights: { exercise: string; detail: string; trend: Trend }[];
    attention: string | null;
    next: { exercise: string; target: string }[];
    sessions: string[];
};

/** JSON schema given to the model (structured output): it can only answer in this shape. */
export const REVIEW_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['verdict', 'headline', 'highlights', 'attention', 'next', 'sessions'],
    properties: {
        verdict: { type: 'string', enum: ['progres', 'stable', 'recul'] },
        headline: { type: 'string', description: 'Une phrase de 15 mots maximum, honnête, sans point d\'exclamation.' },
        highlights: {
            type: 'array',
            description: '2 à 4 exercices ou faits marquants, avec les chiffres.',
            items: {
                type: 'object', additionalProperties: false, required: ['exercise', 'detail', 'trend'],
                properties: {
                    exercise: { type: 'string' },
                    detail: { type: 'string', description: '12 mots maximum, avec les chiffres : « 82,5 kg × 8, +2,5 kg ».' },
                    trend: { type: 'string', enum: ['up', 'flat', 'down'] },
                },
            },
        },
        attention: { type: ['string', 'null'], description: 'Un seul point d\'attention en 20 mots maximum, ou null.' },
        next: {
            type: 'array',
            description: '2 à 4 exercices principaux avec la charge à viser la prochaine fois.',
            items: {
                type: 'object', additionalProperties: false, required: ['exercise', 'target'],
                properties: { exercise: { type: 'string' }, target: { type: 'string', description: '« 85 kg × 6 à 8 »' } },
            },
        },
        sessions: { type: 'array', description: 'Bilan de semaine seulement : les séances à faire la semaine suivante, dans l\'ordre. Sinon, liste vide.', items: { type: 'string' } },
    },
} as const;

const text = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max);

/** The structured review held in a saved text, or null when it is an older Markdown review. */
export function parseReview(saved: string | null | undefined): Review | null {
    const raw = String(saved ?? '').trim();
    if (!raw.startsWith('{')) return null;
    try {
        const data = JSON.parse(raw) as Partial<Review>;
        if (!data || typeof data.headline !== 'string') return null;
        return {
            verdict: data.verdict === 'progres' || data.verdict === 'recul' ? data.verdict : 'stable',
            headline: text(data.headline, 200),
            highlights: (Array.isArray(data.highlights) ? data.highlights : []).slice(0, 6).map((item) => ({
                exercise: text(item?.exercise, 80), detail: text(item?.detail, 160), trend: (item?.trend === 'up' || item?.trend === 'down' ? item.trend : 'flat') as Trend,
            })).filter((item) => item.exercise),
            attention: data.attention ? text(data.attention, 300) : null,
            next: (Array.isArray(data.next) ? data.next : []).slice(0, 6).map((item) => ({ exercise: text(item?.exercise, 80), target: text(item?.target, 80) })).filter((item) => item.exercise),
            sessions: (Array.isArray(data.sessions) ? data.sessions : []).slice(0, 8).map((item) => text(item, 80)).filter(Boolean),
        };
    } catch { return null; }
}

const VERDICT = {
    progres: { label: 'En progrès', color: 'success', icon: 'o-arrow-trending-up' },
    stable: { label: 'Stable', color: 'gray', icon: 'o-minus' },
    recul: { label: 'En recul', color: 'warning', icon: 'o-arrow-trending-down' },
} as const;
const TREND = {
    up: { label: 'Progrès', color: 'success', icon: 'm-arrow-up' },
    flat: { label: 'Stable', color: 'gray', icon: 'm-minus' },
    down: { label: 'Recul', color: 'warning', icon: 'm-arrow-down' },
} as const;

export type Fact = { label: string; value: string };

/** Figures of a workout, computed from the data (not written by the AI): duration, working sets, volume. */
export async function workoutFacts(workoutId: number): Promise<Fact[]> {
    const workout = await mine('workouts').where('id', workoutId).first('started_at', 'ended_at');
    if (!workout) return [];
    const sets = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('workout_id', workoutId).where('is_warmup', false)
        .select('workout_sets.weight', 'workout_sets.reps', 'exercises.kind', 'workout_sets.exercise_id');
    const time = (value: string) => new Date(String(value).replace(' ', 'T') + 'Z').getTime();
    const minutes = workout.ended_at ? Math.round((time(workout.ended_at) - time(workout.started_at)) / 60000) : 0;
    const volume = Math.round(sets.reduce((sum: number, set: any) => sum + (set.kind === 'cardio' ? 0 : Number(set.weight ?? 0) * Number(set.reps ?? 0)), 0));
    return [
        ...(minutes > 0 ? [{ label: 'Durée', value: minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min` }] : []),
        { label: 'Exercices', value: String(new Set(sets.map((set: any) => set.exercise_id)).size) },
        { label: 'Séries', value: String(sets.length) },
        ...(volume > 0 ? [{ label: 'Volume', value: `${volume.toLocaleString('fr-FR')} kg` }] : []),
    ];
}

const rows = (title: string, items: string[]) => (items.length ? `<div class="rv-block"><div class="rv-title">${e(title)}</div>${items.join('')}</div>` : '');

/** A saved review as HTML: structured when it can be, the Markdown text otherwise. */
export function reviewHtml(saved: string | null | undefined, facts: Fact[] = []): string {
    const review = parseReview(saved);
    if (!review) return saved ? `<div class="rv-text">${sanitizeHtml(markdownToHtml(String(saved)))}</div>` : '';
    const verdict = VERDICT[review.verdict];
    return `<div class="rv">
        ${ui.callout({ heading: review.headline, color: verdict.color, icon: verdict.icon, controls: ui.badge({ color: verdict.color }, e(verdict.label)) })}
        ${facts.length ? `<div class="rv-facts">${facts.map((fact) => `<div class="rv-fact"><div class="rv-fact-value">${e(fact.value)}</div><div class="rv-fact-label">${e(fact.label)}</div></div>`).join('')}</div>` : ''}
        ${rows('Ce qui a bougé', review.highlights.map((item) => `<div class="rv-row"><span class="rv-name">${e(item.exercise)}</span><span class="rv-detail">${e(item.detail)}</span>${ui.badge({ color: TREND[item.trend].color, icon: TREND[item.trend].icon }, e(TREND[item.trend].label))}</div>`))}
        ${review.attention ? ui.callout({ heading: 'Point d\'attention', description: review.attention, color: 'warning', icon: 'o-exclamation-triangle' }) : ''}
        ${rows('Séances de la semaine prochaine', review.sessions.map((session, index) => `<div class="rv-row"><span class="rv-step">${index + 1}</span><span class="rv-name">${e(session)}</span></div>`))}
        ${rows('À viser la prochaine fois', review.next.map((item) => `<div class="rv-row"><span class="rv-name">${e(item.exercise)}</span><span class="rv-target">${e(item.target)}</span></div>`))}
    </div>`;
}

/** The same review as Markdown, for the coach chat. */
export function reviewMarkdown(saved: string): string {
    const review = parseReview(saved);
    if (!review) return saved;
    const parts = [`**${VERDICT[review.verdict].label}** · ${review.headline}`];
    if (review.highlights.length) parts.push(review.highlights.map((item) => `- **${item.exercise}** : ${item.detail} (${TREND[item.trend].label.toLowerCase()})`).join('\n'));
    if (review.attention) parts.push(`**Point d'attention** : ${review.attention}`);
    if (review.sessions.length) parts.push(`**Semaine prochaine** : ${review.sessions.join(', ')}`);
    if (review.next.length) parts.push(`**À viser**\n${review.next.map((item) => `- ${item.exercise} : ${item.target}`).join('\n')}`);
    return parts.join('\n\n');
}
