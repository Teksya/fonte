// The live workout, built with Navette components: one tab per exercise, a table of sets with a "done" toggle.
import { exerciseOptions } from '../../options.ts';
import { programAction } from '../programAction.ts';
import { reviewHtml, workoutFacts, type Fact } from '../../review.ts';
import { needsOnboarding } from '../../profile.ts';
import { randomUUID } from 'node:crypto';
import { Action } from '@navette-js/actions';
import { fillSchemaFromRecord, Hidden, Repeater, Select, Textarea, TextInput, Toggle } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Callout, EmbeddedSchema, Flex, Form, Grid, Html, Image, Section, Tab, Tabs, Text, type Schema } from '@navette-js/schemas';
import { e, markdownToHtml, raw, sanitizeHtml } from '@navette-js/support';
import { askCoach, coachEnabled, reviewWorkout } from '../../coach.ts';
import { AiLimitError } from '../../quota.ts';
import { db, mine, own } from '../../database.ts';
import { Equipment, imageUrl, Level, Muscle, Rpe, RPE_HELP, rpeValue } from '../../enums.ts';
import { plates, shortDate } from '../../gym.ts';
import { exerciseHistory } from '../../stats.ts';
import { RoutineExercise } from '../../models/gym.ts';
import { cancelRestPush, scheduleRestPush } from '../../push.ts';
import { uid } from '../../context.ts';
import { VoiceSet } from '../../schemas/components/VoiceSet.ts';
import { InstallHint } from '../../schemas/components/InstallHint.ts';
import { parseSpokenSet } from '../../voice.ts';
import { addExercise, cancelWorkout, deleteSet, finishWorkout, logSet, replaceExercise, sessionState, startWorkout } from '../../session.ts';

type State = Awaited<ReturnType<typeof sessionState>>;
type Item = NonNullable<State['active']>['exercises'][number];
type Row = { client_id: string; set_number: number; weight: number | null; reps: number | null; rpe: string | null; heart_rate?: number | null; done: boolean };

const fr = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
const parse = (v: unknown) => {
    const n = Number(String(v ?? '').replace(',', '.'));
    return v === null || v === '' || v === undefined || !Number.isFinite(n) ? null : n;
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Curve of the best e1RM per workout (inline SVG) and the list of the last workouts, for the "Historique" modal. */
function historyHtml(days: Awaited<ReturnType<typeof exerciseHistory>>, kind: string): string {
    const time = kind !== 'weight' && kind !== 'bodyweight' && kind !== 'assisted';
    if (!days.length) return '<p style="opacity:.7">Pas encore de séance terminée sur cet exercice.</p>';
    const points = [...days].reverse().filter((d) => d.e1rm);
    let chart = '';
    if (!time && points.length >= 2) {
        const values = points.map((d) => Number(d.e1rm)), min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
        const x = (i: number) => 8 + (i * 284) / (points.length - 1), y = (v: number) => 78 - ((v - min) / span) * 62;
        const line = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
        chart = `<svg viewBox="0 0 300 92" role="img" aria-label="1RM estimé de ${e(fr(values[0]))} à ${e(fr(values.at(-1)))} kg" style="width:100%;height:auto;margin-bottom:.25rem">
<polygon points="8,86 ${line} 292,86" fill="currentColor" opacity=".08"/><polyline points="${line}" fill="none" stroke="var(--primary-500,#3b82f6)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
${values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="var(--primary-500,#3b82f6)"/>`).join('')}
<text x="8" y="10" font-size="9" fill="currentColor" opacity=".7">1RM estimé : ${e(fr(values[0]))} → ${e(fr(values.at(-1)))} kg (${values.at(-1)! >= values[0] ? '+' : ''}${e(fr(Math.round((values.at(-1)! - values[0]) * 10) / 10))})</text></svg>`;
    }
    const set = (s: (typeof days)[number]['sets'][number]) => `${s.is_warmup ? '<span style="opacity:.55">éch. ' : '<span>'}${kind === 'cardio' ? `${s.weight ? `${e(fr(s.weight))} km · ` : ''}${e(fr(s.reps))} min${s.heart_rate ? ` · ${e(fr(s.heart_rate))} bpm` : ''}` : time ? `${e(fr(s.reps))} s` : `${e(fr(s.weight ?? 0))} × ${e(fr(s.reps))}`}${s.rpe ? ` <small style="opacity:.6">@${e(fr(s.rpe))}</small>` : ''}</span>`;
    const best = Math.max(0, ...days.map((d) => Number(d.e1rm ?? 0)));
    const rows = days.map((d) => `<tr><td style="padding:.4rem .75rem .4rem 0;white-space:nowrap;vertical-align:top;opacity:.75">${e(shortDate(d.started_at))}</td>
<td style="padding:.4rem 0;display:flex;flex-wrap:wrap;gap:.25rem .75rem">${d.sets.map(set).join('')}</td>
<td style="padding:.4rem 0 .4rem .75rem;white-space:nowrap;text-align:right;vertical-align:top">${d.e1rm && !time ? `${e(fr(d.e1rm))} kg${Number(d.e1rm) === best ? ' · meilleur' : ''}` : ''}</td></tr>`).join('');
    return `${chart}<table style="width:100%;font-size:.875rem;border-collapse:collapse">${rows}</table>`;
}

/** Time spent since the start of the workout: « 0:42 » under an hour, « 1 h 05 » after (same format in public/app.js). */
export function elapsedText(ms: number): string {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export class Seance extends Page {
    static slug = 'seance';
    static title = 'Séance';
    static navigationLabel = 'Séance';
    static navigationIcon = 'o-play-circle';
    static navigationGroup = 'Entraînement';
    static navigationSort = 10;

    static locked = [...Page.locked, 'workoutId'];

    data: Record<string, unknown> = {};
    /** Workout shown when the page was rendered: tells a stale page (workout finished or cancelled elsewhere). */
    workoutId: number | null = null;
    /** End of the current rest (epoch ms) and what it is for. */
    restUntil: number | null = null;
    restLabel: string | null = null;
    /** What comes after the rest: "Série 3", or the next exercise. */
    restNext: string | null = null;
    /** Last answer of the coach asked from this page (Markdown). */
    coachAnswer: string | null = null;
    /**
     * The exercise tab shown ("e2" for the exercise at order 2). Kept on the server: saving a set or adding one renders
     * the page again, and the tab stays the one the user picked. Comes from the browser: checked in formSchema().
     */
    exercise: string | null = null;
    _state: State | null = null;

    async boot(): Promise<void> {
        await super.boot();
        this._state = await sessionState();
        // The latest finished workout, for its AI review on the start screen.
        this._lastWorkout = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').orderBy('started_at', 'desc').first('id', 'name', 'started_at', 'ai_summary');
        this._lastFacts = this._lastWorkout?.ai_summary ? await workoutFacts(this._lastWorkout.id) : [];
    }

    async mount(): Promise<void> {
        // A brand-new account starts with the onboarding.
        if (!this.active && await needsOnboarding()) { this.redirect('/app/bienvenue'); return; }
        this.fillSets();
        // Page opened again during a workout (phone unlocked, reload): back on the exercise of the last set, if it is
        // not finished. Otherwise formSchema() opens the first unfinished exercise.
        if (this.active) {
            const last = await mine('workout_sets').where('workout_id', this.active.id).orderBy('id', 'desc').first('exercise_order');
            const item = last ? this.active.exercises.find((x) => x.order === Number(last.exercise_order)) : null;
            if (item && this.rows(item.order).filter((r) => r.done).length < item.target_sets) this.exercise = `e${item.order}`;
        }
    }

    private get active() {
        return this._state?.active ?? null;
    }

    /** The page shows a workout that no longer exists (finished or cancelled on another device or tab). */
    private get stale(): boolean {
        return this.workoutId !== null && this.active?.id !== this.workoutId;
    }

    /** Explains that the workout shown is gone, and reloads the page. */
    private leaveStalePage(): void {
        Notification.make().warning().title('Cette séance est terminée ou annulée').body('La page est rechargée avec ta séance actuelle.').send();
        this.redirect(Seance.getUrl());
    }

    /**
     * On a stale page, the buttons of the old workout no longer exist on the server: instead of an error, each of them
     * explains what happened and reloads the page.
     */
    protected async getMountableActions(context: Record<string, unknown>): Promise<Action[]> {
        if (!this.stale) return super.getMountableActions(context) as Promise<Action[]>;
        const names = ['askCoach', 'addExercise', 'finish', 'cancel', 'closeAnswer', 'skipRest', 'add', 'delete', 'clone', 'moveUp', 'moveDown', 'reorder',
            ...Array.from({ length: 40 }, (_, i) => [`warmup${i}`, `replace${i}`]).flat()];
        return names.map((name) => Action.make(name).action(() => this.leaveStalePage()));
    }

    /** Fills the set tables: logged sets, then the planned ones prefilled with the target. */
    private fillSets(): void {
        const record: Record<string, Row[]> = {};
        for (const item of this.active?.exercises ?? []) {
            const rows: Row[] = item.sets.filter((s) => !s.is_warmup).map((s) => ({
                client_id: s.client_id ?? randomUUID(), set_number: s.set_number, weight: s.weight, reps: s.reps, rpe: rpeValue(s.rpe), heart_rate: s.heart_rate ?? null, done: true,
            }));
            const lastWeight = rows.at(-1)?.weight ?? item.suggestion?.weight ?? item.previous[0]?.weight ?? null;
            for (let i = rows.length; i < item.target_sets; i++) {
                rows.push({
                    client_id: randomUUID(), set_number: (rows.at(-1)?.set_number ?? 0) + 1,
                    weight: item.kind === 'time' ? null : lastWeight,
                    reps: item.suggestion?.reps ?? item.previous[i]?.reps ?? item.rep_max, rpe: null, done: false,
                });
            }
            record[`ex${item.order}`] = rows;
        }
        this.data = {};
        this.workoutId = this.active?.id ?? null;
        fillSchemaFromRecord(this.getSchema('form'), this.data, record);
    }

    private async reload(): Promise<void> {
        const before = this.active?.id ?? null;
        this._state = await sessionState();
        // Another workout (started, finished): its first unfinished exercise opens.
        if ((this.active?.id ?? null) !== before) this.exercise = null;
        this.fillSets();
    }

    private rows(order: number): Row[] {
        return Object.values((this.data[`ex${order}`] ?? {}) as Record<string, Row>);
    }

    private async saveRow(item: Item, row: Partial<Row>): Promise<void> {
        if (!this.active || !row.client_id) return;
        await logSet(this.active.id, {
            client_id: String(row.client_id), order: item.order, set_number: Number(row.set_number) || 1,
            weight: item.kind === 'time' ? null : parse(row.weight), reps: parse(row.reps), rpe: parse(row.rpe), heart_rate: parse(row.heart_rate),
        });
    }

    /** Seconds of rest left (0 when none). */
    private restLeft(): number {
        return this.restUntil ? Math.max(0, Math.round((this.restUntil - Date.now()) / 1000)) : 0;
    }

    private startRest(item: Item): void {
        const list = this.active?.exercises ?? [];
        const next = list[list.indexOf(item) + 1];
        if (item.superset && next?.superset === item.superset) {
            this.restUntil = null;
            // A superset goes straight to the other exercise: its tab opens.
            this.exercise = `e${next.order}`;
            Notification.make().info().title(`Enchaîne : ${next.name}`).send();
            return;
        }
        this.restUntil = Date.now() + item.rest * 1000;
        this.restLabel = item.name;
        const done = this.rows(item.order).filter((r) => r.done).length;
        this.restNext = done < item.target_sets ? `${item.name} · série ${done + 1}` : next ? `${next.name} · série 1` : 'Dernier exercice terminé';
        // Notification on the phone at the end of the rest, even when locked (if the user enabled them).
        scheduleRestPush(uid(), this.restUntil, this.restNext);
    }

    /** A set said out loud: fills and validates the next set not done of the exercise. */
    async voiceLog(order: number, text: string): Promise<void> {
        const item = this.active?.exercises.find((x) => x.order === order);
        const rows = this.data[`ex${order}`] as Record<string, Row> | undefined;
        if (this.stale) { this.leaveStalePage(); return; }
        if (!item || !rows) return;
        const spoken = parseSpokenSet(text);
        if (spoken.reps === null) {
            Notification.make().warning().title('Je n\'ai pas compris la série').body(`« ${text} » — dis par exemple « 80 kilos, 8 reps, effort 8 ».`).send();
            return;
        }
        const left = this.restLeft();
        if (left > 3) {
            Notification.make().warning().title(`Repos en cours : encore ${mmss(left)}`).body('Attends la fin du repos, ou passe-le avec « Passer le repos ».').send();
            return;
        }
        let entry = Object.entries(rows).find(([, r]) => !r.done);
        if (!entry) {
            const last = Object.values(rows).at(-1);
            const key = `voice-${randomUUID()}`;
            rows[key] = { client_id: randomUUID(), set_number: (Number(last?.set_number) || 0) + 1, weight: last?.weight ?? null, reps: null, rpe: null, done: false };
            entry = [key, rows[key]];
        }
        const [, row] = entry;
        if (item.kind !== 'time' && spoken.weight !== null) row.weight = spoken.weight;
        row.reps = spoken.reps;
        if (spoken.rpe !== null) row.rpe = rpeValue(spoken.rpe);
        row.done = true;
        await this.saveRow(item, row);
        this.startRest(item);
        const what = item.kind === 'time' ? `${row.reps} s` : `${fr(parse(row.weight))} kg × ${row.reps}`;
        Notification.make().success().title(`Série ${row.set_number} enregistrée`).body(`${item.name} : ${what}${row.rpe ? `, effort ${fr(Number(row.rpe))}` : ''}`).send();
    }

    formSchema(schema: Schema): Schema {
        const items = this.active?.exercises ?? [];
        if (!items.length) return schema.components([]);
        const key = (item: Item) => `e${item.order}`;
        // The tab the user picked stays open; the first unfinished exercise is only the starting point (or the fallback
        // when the picked exercise was removed from the workout).
        if (!items.some((item) => key(item) === this.exercise)) {
            const firstOpen = items.find((item) => this.rows(item.order).filter((r) => r.done).length < item.target_sets) ?? items[0];
            this.exercise = key(firstOpen);
        }
        return schema.components([
            Tabs.make('Exercices')
                .livewireProperty('exercise')
                .schema(Object.fromEntries(items.map((item) => [key(item), this.exerciseTab(item)]))),
        ]);
    }

    private exerciseTab(item: Item): Tab {
        const done = () => this.rows(item.order).filter((r) => r.done).length;
        const time = item.kind === 'time';
        const cardio = item.kind === 'cardio';
        const unit = cardio ? 'Km' : item.kind === 'bodyweight' ? 'Lest' : item.kind === 'assisted' ? 'Assist.' : 'Kg';
        const previous = item.previous.length
            ? `Dernière fois${item.last_date ? ` (${shortDate(item.last_date)})` : ''} : ${item.previous.map((p) => (time ? `${p.reps} s` : cardio ? `${p.weight ? `${fr(p.weight)} km en ` : ''}${p.reps} min${p.heart_rate ? ` · ${p.heart_rate} bpm` : ''}` : `${fr(p.weight)} × ${p.reps}${p.rpe ? ` @${fr(p.rpe)}` : ''}`)).join(' · ')}`
            : 'Première fois sur cet exercice.';
        const targetWeight = item.suggestion?.weight ?? item.previous[0]?.weight ?? null;

        return Tab.make(`${item.superset ? `${item.superset} · ` : ''}${item.name}`)
            .badge(() => `${done()}/${item.target_sets}`)
            .badgeColor(() => (done() >= item.target_sets ? 'success' : 'gray'))
            .schema([
                Grid.make({ default: 3 }).dense().schema([
                    Text.make(Muscle.getLabel(item.muscle) ?? item.muscle).badge().color(Muscle.getColor(item.muscle) ?? 'gray'),
                    ...(Equipment.getLabel(item.equipment) ? [Text.make(Equipment.getLabel(item.equipment)!).badge().color('gray')] : []),
                    Text.make(Level.getLabel(item.level) ?? 'Débutant').badge().color(Level.getColor(item.level) ?? 'gray'),
                    Text.make(time ? `${item.rep_min}–${item.rep_max} s` : cardio ? `${item.rep_min}–${item.rep_max} min` : `${item.rep_min}–${item.rep_max} reps`).badge().color('gray').tooltip(cardio ? 'Durée visée.' : 'Fourchette de répétitions visée par série.'),
                    Text.make(`Repos ${mmss(item.rest)}`).badge().color('gray').tooltip('Temps de récupération entre deux séries.'),
                ]),
                ...(item.image_key ? [Grid.make({ default: 2 }).schema([
                    Image.make(imageUrl(item.image_key, 0)!, `${item.name} : position de départ`).imageHeight('8.5rem').alignCenter(),
                    Image.make(imageUrl(item.image_key, 1)!, `${item.name} : position d'arrivée`).imageHeight('8.5rem').alignCenter(),
                ])] : []),
                ...(item.howto ? [Callout.make('Comment faire').description(item.howto).icon('o-light-bulb').color(null)] : []),
                Text.make(previous).size('sm'),
                ...(item.best_e1rm ? [Text.make(`Record : 1RM estimé ${fr(item.best_e1rm)} kg`).size('xs').color('gray').tooltip('1RM estimé : la charge que tu pourrais soulever une seule fois, calculée à partir de tes séries.')] : []),
                ...(item.notes ? [Text.make(item.notes).size('sm').color('gray')] : []),
                Callout.make(item.suggestion ? 'Objectif du jour' : 'Premier essai')
                    .description(item.suggestion?.text ?? (cardio ? 'Note la distance, la durée et, si tu la connais, ta fréquence cardiaque moyenne.' : 'Prends une charge avec laquelle tu finis à 2 répétitions de l\'échec, dans la fourchette.'))
                    .info(),
                ...(cardio ? [] : [VoiceSet.make(item.order).key(`voice${item.order}`)]),
                Repeater.make(`ex${item.order}`)
                    .label('Séries')
                    .hintIcon('o-question-mark-circle', `${cardio ? 'Km : distance. Min. : durée. FC : fréquence cardiaque moyenne (bpm), facultative.' : unit === 'Kg' ? 'Kg : charge totale (barre comprise).' : unit === 'Lest' ? 'Lest : poids ajouté, 0 sans lest.' : unit === 'Assist.' ? "Assist. : aide de l'élastique ou de la machine, moins c'est mieux." : ''} ${cardio ? '' : 'Reps : répétitions vraiment faites. '}Active « Fait » quand la série est finie : elle est enregistrée et le repos démarre.`)
                    .columns({ default: time ? 6 : 8 })
                    .itemLabel(({ state }) => { const r = (state ?? {}) as Partial<Row>; return `Série ${r.set_number ?? ''}${r.done ? ' · faite' : ''}`; })
                    .reorderable(false)
                    .collapsible(false)
                    .addActionLabel('Ajouter une série')
                    .schema([
                        Hidden.make('client_id'),
                        Hidden.make('set_number'),
                        ...(time ? [] : [TextInput.make('weight').label(unit).columnSpan({ default: 2 }).inputMode('decimal').placeholder(item.previous[0]?.weight ? fr(item.previous[0].weight) : '')
                            .live({ onBlur: true }).afterStateUpdated(async ({ get }) => { if (get('done')) await this.saveRow(item, { client_id: String(get('client_id')), set_number: Number(get('set_number')), weight: get('weight') as number, reps: get('reps') as number, rpe: get('rpe') as string, heart_rate: get('heart_rate') as number }); })]),
                        TextInput.make('reps').label(time ? 'Sec.' : cardio ? 'Min.' : 'Reps').columnSpan({ default: 2 }).inputMode('numeric')
                            .live({ onBlur: true }).afterStateUpdated(async ({ get }) => { if (get('done')) await this.saveRow(item, { client_id: String(get('client_id')), set_number: Number(get('set_number')), weight: get('weight') as number, reps: get('reps') as number, rpe: get('rpe') as string, heart_rate: get('heart_rate') as number }); }),
                        ...(cardio ? [TextInput.make('heart_rate').label('FC').columnSpan({ default: 2 }).inputMode('numeric').placeholder('bpm')
                            .live({ onBlur: true }).afterStateUpdated(async ({ get }) => { if (get('done')) await this.saveRow(item, { client_id: String(get('client_id')), set_number: Number(get('set_number')), weight: get('weight') as number, reps: get('reps') as number, heart_rate: get('heart_rate') as number }); })] : []),
                        Select.make('rpe').label('Effort').visible(!cardio).hintIcon('o-question-mark-circle', RPE_HELP).columnSpan({ default: 2 }).options(Rpe).placeholder('–')
                            .live().afterStateUpdated(async ({ get }) => { if (get('done')) await this.saveRow(item, { client_id: String(get('client_id')), set_number: Number(get('set_number')), weight: get('weight') as number, reps: get('reps') as number, rpe: get('rpe') as string, heart_rate: get('heart_rate') as number }); }),
                        Toggle.make('done').label('Fait').inline(false).columnSpan({ default: 2 }).onIcon('m-check').onColor('success')
                            .live().afterStateUpdated(async ({ state, get, set }) => {
                                const clientId = String(get('client_id') || randomUUID());
                                set('client_id', clientId);
                                if (state) {
                                    const left = this.restLeft();
                                    if (left > 3) {
                                        set('done', false);
                                        Notification.make().warning().title(`Repos en cours : encore ${mmss(left)}`)
                                            .body('Attends la fin du repos pour faire la série suivante, sinon tu seras moins fort et la progression sera faussée. Tu peux le passer avec « Passer le repos » en haut.')
                                            .send();
                                        return;
                                    }
                                    if (parse(get('reps')) === null) {
                                        set('done', false);
                                        Notification.make().warning().title(cardio ? 'Indique la durée en minutes' : 'Indique le nombre de répétitions').send();
                                        return;
                                    }
                                    await this.saveRow(item, { client_id: clientId, set_number: Number(get('set_number')), weight: get('weight') as number, reps: get('reps') as number, rpe: get('rpe') as string, heart_rate: get('heart_rate') as number });
                                    this.startRest(item);
                                } else if (this.active) {
                                    await deleteSet(this.active.id, clientId);
                                }
                            }),
                    ])
                    // New row: next set number, same load as the previous row. A deleted row also deletes its logged set.
                    .afterStateUpdated(async ({ old, state, set }) => {
                        const before = Object.values((old ?? {}) as Record<string, Row>);
                        const after = (state ?? {}) as Record<string, Row>;
                        const kept = new Set(Object.values(after).map((r) => r.client_id));
                        for (const row of before) if (row.done && row.client_id && !kept.has(row.client_id) && this.active) await deleteSet(this.active.id, row.client_id);
                        const list = Object.entries(after);
                        let max = Math.max(0, ...list.map(([, r]) => Number(r.set_number) || 0));
                        for (const [key, row] of list) {
                            if (row.client_id) continue;
                            const prev = list.filter(([, r]) => r.client_id).at(-1)?.[1];
                            set(`${key}.client_id`, randomUUID());
                            set(`${key}.set_number`, ++max);
                            if (prev) { set(`${key}.weight`, prev.weight); set(`${key}.reps`, prev.reps); }
                        }
                    }),
                Actions.make([
                    Action.make(`history${item.order}`).label('Historique').icon('o-chart-bar').color('gray')
                        .modalHeading(`Historique : ${item.name}`)
                        .modalDescription(time || cardio ? 'Tes dernières séances sur cet exercice.' : 'Ton 1RM estimé séance après séance, puis le détail de tes dernières séances.')
                        .modalContent(async () => raw(historyHtml(await exerciseHistory(item.exercise_id, 10), item.kind)))
                        .modalSubmitAction(false).modalCancelActionLabel('Fermer'),
                    ...(time || cardio || !targetWeight ? [] : [Action.make(`warmup${item.order}`).label('Échauffement & disques').icon('o-fire').color('gray')
                        .modalHeading(`Échauffement : ${item.name}`)
                        .modalContent(() => {
                            const t = Number(targetWeight);
                            const steps = [[0.4, 8], [0.6, 5], [0.8, 3]].map(([p, r]) => [Math.max(20, Math.round((t * p) / 2.5) * 2.5), r]).filter(([w], j, a) => w < t && (j === 0 || w > a[j - 1][0]));
                            const p = plates(t);
                            return raw(`<p>Vers <strong>${e(fr(t))} kg</strong> :</p><ul style="list-style:disc;padding-left:1.25rem;margin:.5rem 0"><li>barre à vide × 10</li>${steps.map(([w, r]) => `<li>${e(fr(w))} kg × ${r}</li>`).join('')}</ul>${p ? `<p>Disques par côté (barre de 20 kg) : <strong>${e(p)}</strong></p>` : ''}`);
                        })
                        .modalSubmitAction(false).modalCancelActionLabel('Fermer')]),
                    Action.make(`replace${item.order}`).label('Remplacer').icon('o-arrows-right-left').color('gray')
                        .modalHeading(`Remplacer ${item.name}`)
                        .modalDescription('Machine prise ? Les exercices du même muscle sont en tête de liste.')
                        .schema([
                            Select.make('exercise_id').label('Exercice').required()
                                // Same muscle first: the other exercises follow, by name.
                                .options(() => exerciseOptions({ exclude: item.exercise_id, sameMuscleAs: item.muscle }), { searchOnServer: false })
                                .searchable(),
                        ])
                        .modalSubmitActionLabel('Remplacer')
                        .action(async ({ data }) => {
                            if (!this.active) return;
                            await replaceExercise(this.active.id, item.order, Number(data.exercise_id));
                            await this.reload();
                        }),
                ]).key(`actions${item.order}`),
            ]);
    }

    contentSchema(schema: Schema): Schema {
        const state = this._state;
        if (!state?.active) return schema.components(this.startComponents(state));
        const rest = this.restUntil && this.restUntil > Date.now() - 60_000 ? this.restUntil : null;
        return schema.components([
            ...(this.coachAnswer ? [Section.make('Réponse du coach').icon('o-sparkles').compact().collapsible()
                .headerActions([Action.make('closeAnswer').label('Fermer').icon('o-x-mark').color('gray').size('sm').action(() => { this.coachAnswer = null; })])
                .schema([Text.make(raw(sanitizeHtml(markdownToHtml(this.coachAnswer))))])] : []),
            ...(rest ? [Section.make(`Repos · ${this.restLabel ?? ''}`).icon('o-clock').compact()
                .description('Récupère : la série suivante sera meilleure.')
                .headerActions([Action.make('skipRest').label('Passer le repos').icon('o-forward').color('gray').size('sm')
                    .requiresConfirmation()
                    .modalHeading('Passer le repos ?')
                    .modalDescription('Déconseillé : sans récupération tu fais moins de répétitions, la séance est moins efficace et la charge suggérée la prochaine fois sera faussée. Passe-le seulement si tu as vraiment récupéré (attente à une machine, superset).')
                    .modalSubmitActionLabel('Passer quand même')
                    .action(() => { this.restUntil = null; cancelRestPush(uid()); })])
                .schema([Html.make(`<style>
@keyframes rest-flash{0%,100%{background:rgb(22 163 74 / .15)}50%{background:rgb(22 163 74 / .45)}}
.rest-done{animation:rest-flash 1s ease-in-out 4;border-radius:1rem}
</style>
<div x-data="{ left: Math.round((${rest} - Date.now()) / 1000)}"
     x-init="const t = setInterval(() => { left = Math.round((${rest} - Date.now()) / 1000); if (left <= 0) { clearInterval(t); try { navigator.vibrate?.([400, 150, 400, 150, 400]) } catch (e) {} } }, 250)"
     :class="left <= 0 ? 'rest-done' : ''" style="text-align:center;padding:.5rem">
    <div x-show="left > 0" style="font-size:3rem;font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1" x-text="Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')"></div>
    <div x-show="left > 0 && left <= 10" style="font-size:.85rem;font-weight:600;color:rgb(217 119 6)">Prépare-toi…</div>
    <div x-show="left <= 0" style="font-size:2rem;font-weight:800;color:rgb(22 163 74)">C\u2019est reparti !</div>
    <div style="font-size:.9rem;opacity:.75;margin-top:.25rem">Ensuite : ${e(this.restNext ?? '')}</div>
</div>`)])] : []),
            Form.make([EmbeddedSchema.make('form')]).id('form'),
        ]);
    }

    private startComponents(state: State | null): any[] {
        // Not installed yet: how to add the app to the home screen (hidden once installed, or for 7 days).
        const out: any[] = [InstallHint.make('seance').key('installHint')];
        const last = this._lastWorkout;
        if (last && coachEnabled()) {
            // The review costs an AI call: it is made only when asked, from here or from the history.
            const has = Boolean(last.ai_summary);
            out.push(Section.make(`Bilan de ta dernière séance · ${last.name ?? ''}`).icon('o-chat-bubble-left-right').description(shortDate(last.started_at))
                .collapsible().persistCollapsed().key('ai-last-review')
                .headerActions([
                    Action.make('makeReview').label(has ? 'Refaire le bilan' : 'Faire le bilan').icon('o-sparkles').color(has ? 'gray' : 'primary').size('sm')
                        .action(async () => {
                            try {
                                await reviewWorkout(last.id);
                            } catch (error) {
                                if (!(error instanceof AiLimitError)) console.error('Bilan IA :', error);
                                Notification.make().danger().title("Le coach n'a pas pu faire le bilan").body(error instanceof AiLimitError ? error.message : 'Réessaie dans un instant.').send();
                            }
                            await this.reload();
                        }),
                    Action.make('aiSettings').label('Désactiver l\'IA').icon('o-cog-6-tooth').color('gray').size('sm').url('/app/reglages'),
                ])
                // Html and not Text: Text is an inline block, the review would not take the width of the card.
                .schema(has
                    ? [Html.make(reviewHtml(last.ai_summary, this._lastFacts))]
                    : [Text.make('Le coach compare cette séance aux précédentes et te donne les charges à viser la prochaine fois.')]));
        }
        const routines = state?.routines ?? [];
        const ordered = [...routines].sort((a: any, b: any) => Number(b.id === state?.nextRoutineId) - Number(a.id === state?.nextRoutineId));
        for (const routine of ordered as any[]) {
            const isNext = routine.id === state?.nextRoutineId;
            out.push(Section.make(routine.name)
                .icon(isNext ? 'o-star' : 'o-queue-list')
                .description(`${routine.exercise_count} exercices · ${routine.last_done_at ? `dernière fois le ${shortDate(routine.last_done_at)}` : 'jamais faite'}${isNext ? ' · prochaine dans ta rotation' : ''}`)
                .headerActions([Action.make(`start${routine.id}`).label('Commencer').icon('o-play').color(isNext ? 'primary' : 'gray')
                    .action(async () => { await startWorkout(routine.id); await this.reload(); })]));
        }
        if (!routines.length) {
            out.push(Section.make('Pas encore de séance type').icon('o-rectangle-stack')
                .description('Choisis un programme tout fait (full body, haut / bas, push / pull / legs…) : tu peux commencer tout de suite.')
                .headerActions([programAction('startProgram', () => this.reload()).color('primary')]));
        }
        out.push(Section.make('Séance libre').icon('o-plus-circle').description(routines.length ? 'Sans séance type : ajoute les exercices au fur et à mesure.' : 'Crée tes séances types dans « Programmes », ou demande au Coach IA de t\'en faire.')
            .headerActions([Action.make('startFree').label('Commencer').icon('o-play').color('gray')
                .action(async () => { await startWorkout(null); await this.reload(); })]));
        return out;
    }

    _lastWorkout: any = null;
    _lastFacts: Fact[] = [];

    getSubheading(): any {
        const a = this.active;
        if (!a) return 'Choisis ta séance du jour.';
        const total = a.exercises.reduce((n, item) => n + item.target_sets, 0);
        const done = a.exercises.reduce((n, item) => n + this.rows(item.order).filter((r) => r.done).length, 0);
        // Time since « Commencer »: written by the server, then kept running in the browser by public/app.js.
        const started = Date.parse(a.started_at.replace(' ', 'T') + 'Z');
        const elapsed = `<span data-elapsed-since="${started}">${e(elapsedText(Date.now() - started))}</span>`;
        return raw(`${e(a.name ?? 'Séance')} · ${elapsed} · ${done}/${total} séries`);
    }

    getHeaderActions(): Action[] {
        if (!this.active) return [];
        return [
            Action.make('askCoach').label('Coach').icon('o-sparkles').color('primary')
                .visible(coachEnabled())
                .modalHeading('Demander au coach')
                .modalDescription('Il voit ta séance en cours et peut l\'adapter : remplacer un exercice, en ajouter ou en retirer.')
                .schema([
                    Textarea.make('question').hiddenLabel().required().maxLength(1000).rows(3).autosize()
                        .placeholder('J\'ai mal à l\'épaule au développé… La machine est prise… C\'est trop dur…')
                        .helperText('Astuce : touche le micro du clavier de ton téléphone pour dicter.'),
                ])
                .modalSubmitActionLabel('Envoyer')
                .action(async ({ data }) => {
                    try {
                        const reply = await askCoach(`[Message envoyé depuis la page Séance, pendant la séance en cours] ${String(data.question ?? '')}`);
                        this.coachAnswer = reply.answer;
                        if (reply.events.length) Notification.make().success().title('Séance adaptée').body(reply.events.join(' · ')).send();
                    } catch (error) {
                        console.error('Coach IA :', error);
                        Notification.make().danger().title('Le coach n\'a pas pu répondre').body(error instanceof AiLimitError ? error.message : 'Réessaie dans un instant.').send();
                    }
                    await this.reload();
                }),
            Action.make('addExercise').label('Exercice').icon('o-plus').color('gray')
                .modalHeading('Ajouter un exercice')
                .schema([
                    Select.make('exercise_id').label('Exercice').required()
                        .options(() => exerciseOptions(), { searchOnServer: false })
                        .searchable(),
                ])
                .modalSubmitActionLabel('Ajouter')
                .action(async ({ data }) => { if (this.active) { await addExercise(this.active.id, Number(data.exercise_id)); await this.reload(); const added = this.active?.exercises.at(-1); if (added) this.exercise = `e${added.order}`; } }),
            Action.make('finish').label('Terminer').icon('o-flag').color('success')
                .modalHeading('Terminer la séance')
                .modalDescription(coachEnabled() ? 'Le coach IA prépare le bilan de ta séance dans la foulée.' : null)
                .schema([Textarea.make('notes').label('Notes').placeholder('Forme, sommeil, douleurs… (facultatif)').rows(3)])
                .modalSubmitActionLabel('Enregistrer')
                .action(async ({ data }) => {
                    if (!this.active) return;
                    const id = this.active.id;
                    await finishWorkout(id, typeof data.notes === 'string' ? data.notes : null);
                    this.restUntil = null;
                    cancelRestPush(uid());
                    Notification.make().success().title('Séance enregistrée').send();
                    await this.reload();
                }),
            Action.make('cancel').label('Annuler').icon('o-trash').color('danger')
                .requiresConfirmation()
                .modalHeading('Annuler la séance ?')
                .modalDescription('La séance et toutes ses séries seront supprimées.')
                .action(async () => { if (this.active) { await cancelWorkout(this.active.id); this.restUntil = null; cancelRestPush(uid()); await this.reload(); } }),
        ];
    }
}

