// Onboarding: a 5-step wizard shown to a new account (and reachable later from Réglages) that sets up the profile,
// the schedule, the protein goal and a first program.
import { Action } from '@navette-js/actions';
import { CheckboxList, fillSchema, getSchemaState, Radio, Select, Step, Textarea, TextInput, TimePicker, Toggle, ToggleButtons, validateSchema, Wizard } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Callout, EmbeddedSchema, Form, UnorderedList, type Schema } from '@navette-js/schemas';
import { uid } from '../../context.ts';
import { db, mine } from '../../database.ts';
import { CoachStart, CoachTone, Goal, GymAccess, Level, Muscle, Sex, Weekday } from '../../enums.ts';
import { coachEnabled, setFirstAsk } from '../../coach.ts';
import { completeOnboarding, getProfile, recommendProgram, skipOnboarding } from '../../profile.ts';
import { describeProgram, ProgramKind } from '../../programs.ts';
import { getSchedule, isAiAllowed, isAiEnabled } from '../../settings.ts';
import { requestAiAccess } from '../../aiAccess.ts';

const YEAR = new Date().getFullYear();

export class Bienvenue extends Page {
    static slug = 'bienvenue';
    static title = 'Bienvenue';
    static shouldRegisterNavigation = false;
    static callable = ['finish'];

    data: Record<string, unknown> = {};
    _hasRoutines = false;

    async boot(): Promise<void> {
        await super.boot();
        this._hasRoutines = Boolean(await mine('routines').whereNull('archived_at').first('id'));
    }

    async mount(): Promise<void> {
        fillSchema(this.getSchema('form'), this.data);
        const [profile, user, weight] = await Promise.all([
            getProfile(),
            db('users').where('id', uid()).first('name'),
            mine('body_metrics').whereNotNull('weight_kg').orderBy('date', 'desc').first('weight_kg'),
        ]);
        const schedule = getSchedule();
        Object.assign(this.data, {
            first_name: profile?.first_name ?? String(user?.name ?? '').split(' ')[0],
            sex: profile?.sex ?? null, birth_year: profile?.birth_year ?? null, height_cm: profile?.height_cm ?? null, weight_kg: weight?.weight_kg ?? null,
            goal: profile?.goal ?? null, level: profile?.level ?? null, access: profile?.access ?? 'salle', injuries: profile?.injuries ?? null,
            days: schedule.days, time: schedule.time, duration: schedule.duration,
            program: this._hasRoutines ? 'aucun' : recommendProgram({}), ai_enabled: isAiEnabled(),
            coach_tone: 'direct', coach_focus: [], coach_notes: null, coach_start: 'programme', coach_question: null,
        });
    }

    getSubheading(): string {
        return 'Deux minutes pour régler l\'application sur toi. Tout se modifie ensuite dans Réglages.';
    }

    /** Suggested program for the answers given so far. */
    private suggestion() {
        return recommendProgram({ level: this.data.level as string, access: this.data.access as string, goal: this.data.goal as string, days: ((this.data.days ?? []) as string[]).length });
    }

    formSchema(schema: Schema): Schema {
        const suggest = ({ set }: { set: (path: string, value: unknown) => void }) => { if (!this._hasRoutines) set('program', this.suggestion()); };
        const picked = String(this.data.program ?? '');
        const allowed = isAiAllowed();
        const ai = allowed && Boolean(this.data.ai_enabled);
        const focusOptions = Object.fromEntries(Object.entries(Muscle.labels()).filter(([key]) => key !== 'cardio' && key !== 'autre'));
        return schema.components([
            Wizard.make([
                Step.make('Toi').icon('o-user').description('Qui es-tu ?').columns({ default: 1, sm: 2 }).schema([
                    TextInput.make('first_name').label('Prénom').required().maxLength(60).autocomplete('given-name'),
                    ToggleButtons.make('sex').label('Sexe').options(Sex).inline()
                        .helperText('Sert au coach pour adapter ses repères.'),
                    TextInput.make('birth_year').label('Année de naissance').integer().minValue(YEAR - 100).maxValue(YEAR - 10).inputMode('numeric').placeholder(String(YEAR - 30)),
                    TextInput.make('height_cm').label('Taille').integer().minValue(100).maxValue(250).suffix('cm').inputMode('numeric'),
                    TextInput.make('weight_kg').label('Poids').numeric().minValue(25).maxValue(350).suffix('kg').inputMode('decimal')
                        .helperText('Première mesure de ta courbe de poids ; sert aussi à ton objectif de protéines.'),
                ]),
                Step.make('Objectif').icon('o-flag').description('Ce que tu veux').schema([
                    Radio.make('goal').label('Ton objectif principal').options(Goal).required().live().afterStateUpdated(suggest),
                    Radio.make('level').label('Ton niveau en musculation').options(Level).required().live().afterStateUpdated(suggest)
                        .descriptions({ debutant: 'Moins de 6 mois de pratique régulière.', intermediaire: '6 mois à 2 ans : tu connais les mouvements de base.', avance: 'Plus de 2 ans d\'entraînement suivi.' }),
                    Textarea.make('injuries').label('Blessures ou douleurs à ménager').rows(2).maxLength(500).placeholder('Épaule droite fragile, mal au bas du dos… (facultatif)'),
                ]),
                Step.make('Organisation').icon('o-calendar-days').description('Où et quand').columns({ default: 1, sm: 2 }).schema([
                    Radio.make('access').label('Où t\'entraînes-tu ?').options(GymAccess).required().live().afterStateUpdated(suggest).columnSpan('full'),
                    CheckboxList.make('days').label('Tes jours d\'entraînement').options(Weekday).columns(4).live().afterStateUpdated(suggest).columnSpan('full')
                        .helperText('Tes prochaines séances seront placées sur ces jours dans ton agenda.'),
                    TimePicker.make('time').label('Heure habituelle').seconds(false).native(),
                    TextInput.make('duration').label('Durée d\'une séance').integer().minValue(15).maxValue(240).suffix('min').inputMode('numeric'),
                ]),
                Step.make('Programme').icon('o-rectangle-stack').description('Pour démarrer').schema([
                    ...(this._hasRoutines ? [Callout.make('Tu as déjà des séances types').description('Un programme choisi ici s\'ajoute à la suite de ta rotation, sans rien remplacer.').info()] : []),
                    Radio.make('program').label('Ton programme').required().live()
                        .options({ ...ProgramKind.labels(), aucun: 'Aucun pour l\'instant' })
                        .descriptions({ ...ProgramKind.descriptions(), aucun: 'Tu crées tes séances toi-même, ou tu demandes au coach.' }),
                    ...(ProgramKind.has(picked)
                        ? [Callout.make(`${ProgramKind.getLabel(picked)}${!this._hasRoutines && picked === this.suggestion() ? ' · conseillé pour toi' : ''}`)
                            .description(describeProgram(picked as ProgramKind).join(' — ')).icon('o-sparkles').color('gray')]
                        : []),
                ]),
                Step.make('Coach IA').icon('o-chat-bubble-left-right').description('Avec ou sans').schema(!allowed ? [
                    Callout.make('Le coach IA s\'ouvre sur demande')
                        .description('Il est activé compte par compte par l\'administrateur ; tu seras prévenu par une notification. Tout le reste fonctionne sans.')
                        .icon('o-lock-closed').color('gray'),
                    Toggle.make('ai_request').label('Demander l\'accès au coach IA').default(true)
                        .helperText('Tu pourras aussi le demander plus tard dans Réglages'),
                ] : [
                    Toggle.make('ai_enabled').label('Activer le coach IA').live()
                        .helperText('Tu peux t\'en passer : l\'application reste complète sans lui, et il se réactive à tout moment dans Réglages'),
                    ...(ai
                        ? [
                            UnorderedList.make([
                                'Un chat qui connaît ton profil, ton programme et tout ton historique',
                                'Un bouton « Coach » pendant la séance : charge, remplacement d\'exercice, douleur',
                                'Un bilan après chaque séance et un bilan de la semaine le dimanche soir',
                                'Il peut créer ou ajuster tes séances types, avec ton accord',
                            ]).columns(1).size('sm'),
                            Radio.make('coach_tone').label('Comment doit-il te parler ?').options(CoachTone).required(),
                            Select.make('coach_focus').label('Muscles à développer en priorité').options(focusOptions).multiple().searchable().maxItems(4)
                                .placeholder('Aucune priorité : développement équilibré'),
                            Textarea.make('coach_notes').label('Ce qu\'il doit savoir sur toi').rows(2).maxLength(500)
                                .placeholder('Exercices que tu aimes ou que tu évites, matériel précis de ta salle, sport pratiqué à côté… (facultatif)'),
                            Radio.make('coach_start').label('Pour démarrer').options(CoachStart).required(),
                            Textarea.make('coach_question').label('Ta première question au coach').rows(2).maxLength(500)
                                .placeholder('Comment progresser au développé couché ? Combien de séances par semaine ? (facultatif)'),
                        ]
                        : [Callout.make('Coach IA désactivé').description('Aucune donnée n\'est envoyée à l\'IA. Tu gardes le programme, le suivi des séances, les records et les statistiques : valide pour terminer.').icon('o-check-circle').color('gray')]),
                ]),
            ])
                .submitAction(Action.make('finish').label('C\'est parti').icon('o-check').action('finish'))
                .cancelAction(Action.make('skip').label('Plus tard').color('gray')
                    .requiresConfirmation()
                    .modalHeading('Passer la configuration ?')
                    .modalDescription('Tu pourras la refaire à tout moment depuis Réglages.')
                    .action(async () => { await skipOnboarding(); this.redirect('/app/seance'); })),
        ]);
    }

    contentSchema(schema: Schema): Schema {
        return schema.components([Form.make([EmbeddedSchema.make('form')]).id('form')]);
    }

    async finish(): Promise<void> {
        const form = this.getSchema('form');
        this._errors = await validateSchema(form);
        if (Object.keys(this._errors).length) {
            Notification.make().danger().title('Il manque une réponse').body('Reviens sur les étapes précédentes : les champs à compléter sont signalés.').send();
            return;
        }
        const state = await getSchemaState(form);
        try {
            const result = await completeOnboarding({ ...state, ai_enabled: Boolean(state.ai_enabled) } as any);
            if (!isAiAllowed() && state.ai_request) await requestAiAccess();
            Notification.make().success().title(`Bienvenue, ${String(state.first_name).trim()} !`)
                .body(result.program.length ? `Ton programme est prêt : ${result.program.join(', ')}. Commence quand tu veux.` : 'Ton compte est configuré.').send();
            // The coach's first job, when asked: a made-to-measure program, or the first question. It takes up to a minute:
            // the request is kept and the chat sends it when its page opens, with its usual « is writing » indicator.
            const asks: string[] = [];
            if (state.ai_enabled && state.coach_start === 'sur_mesure') asks.push('Je viens de créer mon compte. À partir de mon profil (objectif, niveau, matériel, jours disponibles, blessures, muscles prioritaires), propose-moi un programme sur mesure et crée les séances types correspondantes.');
            if (state.ai_enabled && String(state.coach_question ?? '').trim()) asks.push(String(state.coach_question).trim().slice(0, 500));
            if (asks.length && coachEnabled()) {
                await setFirstAsk(asks.join('\n\n'));
                this.redirect('/app/coach');
                return;
            }
            this.redirect('/app/seance');
        } catch (error) {
            Notification.make().danger().title('Configuration impossible').body(error instanceof Error ? error.message : null).send();
        }
    }
}
