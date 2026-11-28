// Preferences: training schedule, calendar subscription, AI features.
import { Action } from '@navette-js/actions';
import { CheckboxList, fillSchema, TextInput, TimePicker, Toggle } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Callout, EmbeddedSchema, Form, Section, Text, UnorderedList, type Schema } from '@navette-js/schemas';
import { Weekday } from '../../enums.ts';
import { InstallHint } from '../../schemas/components/InstallHint.ts';
import { PushToggle } from '../../schemas/components/PushToggle.ts';
import { getCalendarToken, getSchedule, isAiAllowed, isAiEnabled, regenerateCalendarToken, setAiEnabled, setSchedule } from '../../settings.ts';
import { aiUsageToday, limits } from '../../quota.ts';
import { modelName } from '../../coach.ts';
import { proteinGoal, setProteinGoal } from '../../protein.ts';
import { aiRequestedAt, requestAiAccess } from '../../aiAccess.ts';
import { deleteAccount, deletionBlocker } from '../../erase.ts';
import { uid } from '../../context.ts';
import { db } from '../../database.ts';
import { shortDate } from '../../gym.ts';

const appUrl = () => (process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, '');

export class Reglages extends Page {
    static slug = 'reglages';
    static title = 'Réglages';
    static navigationIcon = 'o-cog-6-tooth';
    static navigationGroup = 'Réglages';
    static navigationSort = 1;

    data: Record<string, unknown> = {};
    _usage: Awaited<ReturnType<typeof aiUsageToday>> | null = null;
    _aiRequestedAt: string | null = null;
    _email = '';

    async boot(): Promise<void> {
        await super.boot();
        this._usage = await aiUsageToday();
        if (!isAiAllowed()) this._aiRequestedAt = await aiRequestedAt();
        this._email = String((await db('users').where('id', uid()).first('email'))?.email ?? '');
    }

    async mount(): Promise<void> {
        fillSchema(this.getSchema('form'), this.data);
        const schedule = getSchedule();
        const goal = await proteinGoal();
        Object.assign(this.data, { ai_enabled: isAiEnabled(), days: schedule.days, time: schedule.time, duration: schedule.duration, protein_goal: goal.custom ? goal.grams : null });
    }

    private async saveSchedule(): Promise<void> {
        await setSchedule({ days: this.data.days as string[], time: String(this.data.time ?? ''), duration: Number(this.data.duration) });
    }

    formSchema(schema: Schema): Schema {
        return schema.components([
            Section.make('Planning')
                .aside()
                .icon('o-calendar-days')
                .description('Tes jours d\'entraînement : les prochaines séances de ta rotation sont placées dessus, dans ton agenda.')
                .schema([
                    CheckboxList.make('days').label('Jours d\'entraînement').options(Weekday).columns(4)
                        .live().afterStateUpdated(() => this.saveSchedule()),
                    TimePicker.make('time').label('Heure').seconds(false).native()
                        .live({ onBlur: true }).afterStateUpdated(() => this.saveSchedule()),
                    TextInput.make('duration').label('Durée d\'une séance').integer().minValue(15).maxValue(240).suffix('min').inputMode('numeric')
                        .live({ onBlur: true }).afterStateUpdated(() => this.saveSchedule()),
                ])
                .columns({ default: 1, sm: 2 }),
            Section.make('Protéines')
                .aside()
                .icon('o-beaker')
                .description('Objectif du jour, suivi depuis le tableau de bord. Vide : 1,8 g par kg de ton dernier poids enregistré.')
                .schema([
                    TextInput.make('protein_goal').label('Objectif par jour').integer().minValue(20).maxValue(400).suffix('g').inputMode('numeric')
                        .live({ onBlur: true }).afterStateUpdated(async ({ state }) => { await setProteinGoal(state ? Number(state) : null); }),
                ]),
            Section.make('Fonctions IA')
                .aside()
                .icon('o-sparkles')
                .description('Le coach IA, les bilans de séance et le bilan du dimanche. Tu peux t\'en passer : l\'application reste complète sans eux.')
                .schema(!isAiAllowed() ? [
                    this._aiRequestedAt
                        ? Callout.make('Demande envoyée')
                            .description(`Le ${shortDate(this._aiRequestedAt)}. Tu recevras une notification (la cloche) dès que le coach sera activé pour ton compte.`)
                            .icon('o-clock').color('info')
                        : Callout.make('Pas encore ouvert pour ton compte')
                            .description('Le coach IA, les bilans de séance et le bilan du dimanche sont activés compte par compte par l\'administrateur. Tout le reste de l\'application fonctionne sans.')
                            .icon('o-lock-closed').color('gray')
                            .footerActions([
                                Action.make('requestAi').label('Demander l\'accès').icon('o-paper-airplane').color('primary')
                                    .action(async () => {
                                        await requestAiAccess();
                                        this._aiRequestedAt = await aiRequestedAt();
                                        Notification.make().success().title('Demande envoyée').body('Tu seras prévenu par une notification dès que c\'est activé.').send();
                                    }),
                            ]),
                ] : [
                    Toggle.make('ai_enabled').label('Activer les fonctions IA')
                        .live()
                        .afterStateUpdated(async ({ state }) => {
                            await setAiEnabled(Boolean(state));
                            Notification.make().success().title(state ? 'Fonctions IA activées' : 'Fonctions IA désactivées').body('Recharge la page pour mettre à jour le menu.').send();
                        }),
                    Text.make(`Modèle : ${modelName()} (Anthropic)`).badge().color('gray').icon('o-cpu-chip')
                        .tooltip('Le modèle qui répond au coach et écrit les bilans. S’il est surchargé, Anthropic peut faire répondre un modèle de secours.'),
                    Text.make(() => {
                        const u = this._usage;
                        if (!u) return '';
                        if (u.unlimited) return `Aujourd'hui : ${u.chat} messages, ${u.review} bilans (administrateur : pas de limite personnelle).`;
                        const max = limits();
                        return `Aujourd'hui : ${u.chat}/${max.chat} messages au coach · ${u.review}/${max.review} bilans de séance · ${Math.round((u.tokens / max.userTokens) * 100)} % de ta limite du jour.`;
                    }).badge().color('gray'),
                    UnorderedList.make([
                        'Désactivées : la page Coach IA disparaît du menu,',
                        'plus de bouton « Coach » ni de bilan de séance sur la page Séance,',
                        'plus de bouton « Bilan IA » dans l\'historique ni de bilan du dimanche,',
                        'et plus aucun appel à l\'API Claude (donc aucun coût).',
                    ]).columns(1).size('sm'),
                ]),
        ]);
    }

    contentSchema(schema: Schema): Schema {
        const https = `${appUrl()}/calendar/${getCalendarToken()}.ics`;
        const webcal = https.replace(/^https?:/, 'webcal:');
        const online = /^https:/.test(appUrl());
        return schema.components([
            Section.make('Mon profil')
                .icon('o-user')
                .description('Prénom, âge, taille, objectif, niveau, matériel et programme : refais la configuration du début quand ta situation change.')
                .aside()
                .schema([Actions.make([Action.make('onboarding').label('Refaire la configuration').icon('o-adjustments-horizontal').url('/app/bienvenue')]).key('profileActions')]),
            Section.make('Application et notifications')
                .aside()
                .icon('o-bell')
                .description('Installe Fonte sur ton téléphone et reçois une notification à la fin de chaque repos.')
                .schema([InstallHint.make('settings').key('installHint'), PushToggle.make().key('pushToggle')]),
            Form.make([EmbeddedSchema.make('form')]).id('form'),
            Section.make('Agenda du téléphone')
                .aside()
                .icon('o-device-phone-mobile')
                .description('Abonne ton agenda à ce lien : tes séances faites et tes prochaines séances apparaissent dans Google Agenda, Apple Calendrier ou Outlook, et se mettent à jour toutes seules.')
                .schema([
                    Text.make(https).copyable().fontFamily('mono').size('xs'),
                    UnorderedList.make([
                        'iPhone : Réglages › Calendrier › Comptes › Ajouter un compte › Autre › Ajouter un calendrier avec abonnement, puis colle le lien.',
                        'Google Agenda (ordinateur) : « Autres agendas » › + › « À partir de l\'URL », puis colle le lien. Il apparaît ensuite sur le téléphone.',
                        'Garde ce lien pour toi : il donne accès à tes séances sans mot de passe.',
                    ]).columns(1).size('sm'),
                    ...(online ? [] : [Callout.make('Il faut que l\'application soit en ligne')
                        .description('Google et l\'iPhone doivent pouvoir joindre ce lien depuis Internet. Tant que l\'application tourne seulement sur ton PC, l\'abonnement ne se mettra pas à jour.')
                        .warning()]),
                    Actions.make([
                        Action.make('openCalendar').label('Ouvrir dans Calendrier').icon('o-calendar').url(webcal),
                        Action.make('regenerate').label('Nouveau lien').icon('o-arrow-path').color('gray')
                            .requiresConfirmation()
                            .modalDescription('L\'ancien lien cesse de fonctionner : les agendas abonnés devront utiliser le nouveau.')
                            .action(async () => { await regenerateCalendarToken(); Notification.make().success().title('Nouveau lien créé').send(); }),
                    ]).key('calendarActions'),
                ]),
            Section.make('Mon compte et mes données')
                .aside()
                .icon('o-shield-check')
                .description('Ce que l\'application garde sur toi, et comment tout effacer.')
                .schema([
                    Actions.make([
                        Action.make('privacy').label('Politique de confidentialité').icon('o-document-text').color('gray').url('/confidentialite').openUrlInNewTab(),
                        Action.make('terms').label('Conditions d\'utilisation').icon('o-document-check').color('gray').url('/conditions').openUrlInNewTab(),
                        Action.make('legal').label('Mentions légales').icon('o-scale').color('gray').url('/mentions-legales').openUrlInNewTab(),
                        Action.make('deleteAccount').label('Supprimer mon compte').icon('o-trash').color('danger')
                            .modalHeading('Supprimer ton compte ?')
                            .modalDescription('Tout est effacé tout de suite et pour de bon : séances, programmes, records, mesures, photos, échanges avec le coach. Télécharge d\'abord ta sauvegarde (page Données) si tu veux la garder.')
                            .modalIcon('o-exclamation-triangle').modalIconColor('danger')
                            .schema([TextInput.make('confirm').label('Tape ton adresse e-mail pour confirmer').required().placeholder(this._email)])
                            .modalSubmitActionLabel('Tout supprimer')
                            .action(async ({ data }: any) => {
                                if (String(data.confirm ?? '').trim().toLowerCase() !== this._email.toLowerCase()) {
                                    Notification.make().danger().title('L\'adresse ne correspond pas').body('Rien n\'a été supprimé.').send();
                                    return;
                                }
                                const blocker = await deletionBlocker(uid());
                                if (blocker) { Notification.make().danger().title('Compte non supprimé').body(blocker).send(); return; }
                                await deleteAccount(uid());
                                this.redirect('/app/login');
                            }),
                    ]).key('accountActions'),
                ]),
        ]);
    }
}
