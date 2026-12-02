// Nutrition: the day's food log against the needs computed from the profile, the AI to estimate a meal or prepare a
// day of meals, and the settings of the calculation.
import { Action } from '@navette-js/actions';
import { fillSchema, Radio, Select, Textarea, TextInput, ToggleButtons } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Callout, EmbeddedSchema, Form, Html, Section, Text, UnorderedList, type Schema } from '@navette-js/schemas';
import { coachEnabled } from '../../coach.ts';
import { DailyActivity, Diet, FoodBudget, Goal, Meal } from '../../enums.ts';
import { shortDate } from '../../gym.ts';
import { getSchedule } from '../../settings.ts';
import { addFood, AVERAGE_NEEDS, dailyNeeds, getNutritionPrefs, GOAL_ADJUSTMENT, setNutritionPrefs, type Needs, type NutritionPrefs } from '../../nutrition.ts';
import { estimateHtml, estimateMeal, lastMealPlan, logEstimate, mealPlanHtml, planMeals, type MealPlan } from '../../nutritionAi.ts';
import { AiLimitError } from '../../quota.ts';
import { addFoodAction, copyDayAction, currentMeal, FoodLogTable, foodFields, NutritionToday, recentAction } from '../widgets/NutritionWidgets.ts';
import { recentFoods, type Recent } from '../../foods.ts';

const fr = (n: number) => Math.round(n).toLocaleString('fr-FR');
const aiError = (title: string, error: unknown) => {
    if (!(error instanceof AiLimitError)) console.error(title, error);
    Notification.make().danger().title(title).body(error instanceof AiLimitError ? error.message : 'Réessaie dans un instant.').send();
};

export class Nutrition extends Page {
    static slug = 'nutrition';
    static title = 'Nutrition';
    static navigationIcon = 'o-fire';
    static navigationGroup = 'Nutrition';
    static navigationSort = 1;

    data: Record<string, unknown> = {};
    _needs: Needs | null = null;
    _prefs: NutritionPrefs | null = null;
    _plan: MealPlan | null = null;
    _recents: Recent[] = [];

    async boot(): Promise<void> {
        await super.boot();
        [this._needs, this._prefs, this._plan, this._recents] = await Promise.all([dailyNeeds(), getNutritionPrefs(), lastMealPlan(), recentFoods()]);
    }

    async mount(): Promise<void> {
        fillSchema(this.getSchema('form'), this.data);
        Object.assign(this.data, { activity: this._prefs!.activity, kcal_custom: this._prefs!.kcal_custom });
    }

    getSubheading(): string {
        const needs = this._needs!;
        return needs.kcal ? `Ton objectif : ${fr(needs.kcal)} kcal et ${fr(needs.protein)} g de protéines par jour` : 'Complète ton profil pour calculer tes besoins';
    }

    getHeaderWidgets() {
        return [NutritionToday, FoodLogTable];
    }

    getHeaderWidgetsColumns() {
        return 1;
    }

    private changed(): void {
        this.dispatch('food-changed');
    }

    getHeaderActions(): Action[] {
        const ai = coachEnabled();
        return [
            addFoodAction(() => this.changed()),
            ...(this._recents.length ? [recentAction(() => this.changed(), this._recents), copyDayAction(() => this.changed())] : []),
            Action.make('manualFood').label('Saisie libre').icon('o-pencil').color('gray')
                .modalHeading('Saisir des valeurs')
                .modalDescription('Pour un produit dont tu lis l\'étiquette : les valeurs de ta portion (l\'emballage les donne souvent pour 100 g). Pour un produit que tu prends souvent, crée-le plutôt dans « Mes aliments ».')
                .schema(foodFields())
                .fillForm(() => ({ meal: currentMeal() }))
                .modalSubmitActionLabel('Ajouter')
                .action(async ({ data }: any) => {
                    try { await addFood(data); } catch (error) { Notification.make().danger().title(error instanceof Error ? error.message : 'Ajout impossible').send(); return; }
                    Notification.make().success().title('Ajouté au journal').send();
                    this.changed();
                }),
            ...(ai ? [
                Action.make('estimateFood').label('Estimer un repas').icon('o-sparkles').color('gray')
                    .modalHeading('Décris ton repas')
                    .modalDescription('L\'IA reconnaît les aliments et leurs quantités, et prend les valeurs dans la table Ciqual de l\'Anses. Plus tu donnes les quantités, plus c\'est juste.')
                    .schema([
                        Select.make('meal').label('Repas').options(Meal).searchable(false),
                        Textarea.make('description').label('Ce que tu as mangé').required().rows(3).maxLength(600)
                            .placeholder('Une assiette de pâtes bolognaise (environ 100 g de pâtes crues), un yaourt nature et une pomme'),
                    ])
                    .fillForm(() => ({ meal: currentMeal() }))
                    .modalSubmitActionLabel('Estimer et ajouter')
                    .action(async ({ data }: any) => {
                        try {
                            const estimate = await estimateMeal(String(data.description));
                            await logEstimate(estimate, data.meal || null);
                            const guessed = estimate.items.filter((item) => item.source === 'estimate').length;
                            Notification.make().success().title(`${estimate.label} : ${fr(estimate.kcal)} kcal`)
                                .body(`${estimateHtml(estimate)}<p style="margin-top:.5rem">${guessed ? `${guessed} aliment(s) introuvable(s) dans la table, estimé(s) par l'IA. ` : 'Valeurs de la table Ciqual. '}Ajouté au journal, une ligne par aliment.</p>`).duration(12000).send();
                            this.changed();
                        } catch (error) { aiError('L\'IA n\'a pas pu estimer ce repas', error); }
                    }),
                Action.make('planMeals').label('Préparer mes repas').icon('o-calendar-days').color('gray')
                    .modalHeading('Préparer les repas d\'une journée')
                    .modalDescription('L\'IA compose des repas qui tiennent ton objectif, avec les quantités, la préparation et la liste de courses. Compte une minute. En cas d\'allergie, vérifie toujours les étiquettes : l\'IA peut se tromper.')
                    .modalWidth('3xl')
                    .schema([
                        ToggleButtons.make('day').label('Pour un jour').options({ entrainement: 'D\'entraînement', repos: 'De repos' }).inline().required(),
                        Select.make('diet').label('Alimentation').options(Diet).required().searchable(false),
                        Select.make('meals_per_day').label('Repas et collations').options({ 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' }).required().searchable(false),
                        TextInput.make('allergies').label('Allergies ou intolérances').maxLength(300).placeholder('Arachide, lactose…'),
                        TextInput.make('dislikes').label('Ce que tu n\'aimes pas').maxLength(300).placeholder('Poisson, champignons…'),
                        Radio.make('budget').label('Budget').options(FoodBudget).inline().required(),
                        Select.make('cook_minutes').label('Temps de cuisine par repas').options({ 10: '10 min', 20: '20 min', 30: '30 min', 45: '45 min', 60: '1 h' }).required().searchable(false),
                        Textarea.make('note').label('Une précision').rows(2).maxLength(300).placeholder('Je mange au self le midi, je n\'ai qu\'un micro-ondes au travail…'),
                    ])
                    .fillForm(async () => {
                        const prefs = await getNutritionPrefs();
                        return { day: 'entrainement', diet: prefs.diet, meals_per_day: String(prefs.meals_per_day), allergies: prefs.allergies, dislikes: prefs.dislikes, budget: prefs.budget, cook_minutes: String(prefs.cook_minutes) };
                    })
                    .modalSubmitActionLabel('Préparer')
                    .action(async ({ data }: any) => {
                        this._prefs = await setNutritionPrefs({ diet: data.diet, meals_per_day: Number(data.meals_per_day), allergies: data.allergies ?? '', dislikes: data.dislikes ?? '', budget: data.budget, cook_minutes: Number(data.cook_minutes) });
                        try {
                            this._plan = await planMeals({ day: data.day === 'repos' ? 'repos' : 'entrainement', note: data.note ?? null });
                            Notification.make().success().title('Tes repas sont prêts').body('Plus bas sur la page, avec la liste de courses.').send();
                        } catch (error) { aiError('L\'IA n\'a pas pu préparer tes repas', error); }
                    }),
            ] : []),
        ];
    }

    formSchema(schema: Schema): Schema {
        return schema.components([
            Section.make('Ton calcul')
                .aside()
                .icon('o-calculator')
                .description('Ton activité hors salle compte autant que tes séances. Tu peux aussi fixer toi-même ton objectif de calories.')
                .schema([
                    Radio.make('activity').label('Dans la journée, tu es').options(DailyActivity).required()
                        .live().afterStateUpdated(async ({ state }) => { await setNutritionPrefs({ activity: String(state) }); await this.boot(); this.changed(); }),
                    TextInput.make('kcal_custom').label('Objectif de calories choisi').integer().minValue(1000).maxValue(6000).suffix('kcal').inputMode('numeric')
                        .placeholder(this._needs?.maintenance ? 'Calcul automatique' : '2 200')
                        .helperText('Vide : calculé à partir de ton profil et de ta dernière pesée. Les protéines se règlent dans Réglages.')
                        .live({ onBlur: true }).afterStateUpdated(async ({ state }) => { await setNutritionPrefs({ kcal_custom: state ? Number(state) : null }); await this.boot(); this.changed(); }),
                ]),
        ]);
    }

    contentSchema(schema: Schema): Schema {
        const needs = this._needs!;
        const goal = needs.goal ? Goal.getLabel(needs.goal) : null;
        const adjustment = GOAL_ADJUSTMENT[needs.goal ?? ''] ?? 0;
        return schema.components([
            ...(needs.missing.length ? [Callout.make('Il manque des informations pour calculer tes besoins')
                .description(`Ajoute ${needs.missing.join(', ')}. En attendant, les repères moyens sont plus bas.`)
                .icon('o-information-circle').color('warning')
                .footerActions([
                    Action.make('profile').label('Compléter mon profil').icon('o-user').url('/app/bienvenue'),
                    Action.make('weight').label('Noter mon poids').icon('o-scale').color('gray').url('/app/corps/create'),
                ])] : []),
            ...(this._plan ? [Section.make('Tes repas préparés')
                .icon('o-calendar-days')
                .description(`Préparés le ${shortDate(this._plan.created_at)}. Pour une autre journée : « Préparer mes repas ».`)
                .collapsible().persistCollapsed().key('meal-plan')
                .schema([Html.make(mealPlanHtml(this._plan))])] : []),
            Section.make('Tes besoins')
                .aside()
                .icon('o-fire')
                .description('Des estimations, pas des mesures ni un avis médical : suis ton poids sur deux ou trois semaines et ajuste de 100 à 200 kcal si besoin.')
                .schema(needs.kcal ? [
                    UnorderedList.make([
                        ...(needs.bmr ? [
                            Text.make(`Au repos, ton corps dépense environ ${fr(needs.bmr)} kcal par jour (formule de Mifflin-St Jeor : poids, taille, âge, sexe).`),
                            Text.make(`Avec ton activité et tes ${this.trainingDays()} séances par semaine (× ${needs.factor.toLocaleString('fr-FR')}), tu dépenses environ ${fr(needs.maintenance!)} kcal : c'est ton maintien.`),
                        ] : []),
                        Text.make(needs.kcalCustom
                            ? `Tu as choisi ${fr(needs.kcal)} kcal par jour.`
                            : `${goal ? `Objectif « ${goal} » : ` : ''}${adjustment > 0 ? `+${Math.round(adjustment * 100)} % pour construire du muscle sans trop de gras` : adjustment < 0 ? `${Math.round(adjustment * 100)} % pour perdre du gras en gardant ton muscle` : 'on reste au maintien'}, soit ${fr(needs.kcal)} kcal.`),
                        Text.make(`Protéines ${fr(needs.protein)} g, lipides ${fr(needs.fat!)} g (un quart des calories), glucides ${fr(needs.carbs!)} g (le reste, ton carburant pour les séances).`),
                        ...(needs.waterL ? [Text.make(`Eau : environ ${needs.waterL.toLocaleString('fr-FR')} L par jour, plus un demi-litre à un litre par heure de séance.`)] : []),
                    ]).columns(1).size('sm'),
                ] : [Text.make('Complète ton profil pour voir le détail du calcul.').color('gray')]),
            Form.make([EmbeddedSchema.make('form')]).id('form'),
            Section.make('Repères moyens')
                .aside()
                .icon('o-scale')
                .description('Pour un adulte modérément actif. Utile pour se situer, pas pour remplacer ton calcul.')
                .schema([
                    UnorderedList.make([
                        Text.make(`Homme : environ ${fr(AVERAGE_NEEDS.homme)} kcal par jour.`),
                        Text.make(`Femme : environ ${fr(AVERAGE_NEEDS.femme)} kcal par jour.`),
                        Text.make('Plus grand, plus lourd, plus jeune ou plus actif : plus de besoins. L\'inverse : moins.'),
                    ]).columns(1).size('sm'),
                    Actions.make([Action.make('guide').label('Lire le guide nutrition').icon('o-book-open').color('gray').url('/app/nutrition/guide')]).key('guideLink'),
                ]),
        ]);
    }

    private trainingDays(): number {
        return getSchedule().days.length;
    }
}
