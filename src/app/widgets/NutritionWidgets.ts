// Nutrition page: the figures of the day against the needs, and the food log of the day.
import { Action } from '@navette-js/actions';
import { ObjectionAdapter } from '@navette-js/database';
import { CheckboxList, DatePicker, Select, TextInput } from '@navette-js/forms';
import { Notification, Stat, StatsOverviewWidget, TableWidget } from '@navette-js/panels';
import { TextColumn, type Table } from '@navette-js/tables';
import { uid } from '../../context.ts';
import { Meal } from '../../enums.ts';
import { FoodEntry } from '../../models/gym.ts';
import { dailyNeeds, dayTotals, deleteFood } from '../../nutrition.ts';
import { today } from '../../protein.ts';
import { mine } from '../../database.ts';
import { addAgain, addChoice, amountOf, choiceLabel, copyDay, foodChoice, recentFoods, searchFoods, unitsFor } from '../../foods.ts';

const fr = (n: number) => Math.round(n).toLocaleString('fr-FR');
const left = (eaten: number, target: number | null, unit: string) => {
    if (!target) return 'Objectif à calculer : complète ton profil';
    const rest = target - eaten;
    return rest >= 0 ? `Reste ${fr(rest)} ${unit} sur ${fr(target)}` : `${fr(-rest)} ${unit} au-dessus de ${fr(target)}`;
};

/** Eaten today against the daily needs. The calories carry the accent; the macronutrients are plain figures. */
export class NutritionToday extends StatsOverviewWidget {
    static isLazy = false;
    static listeners = { ...((StatsOverviewWidget as any).listeners ?? {}), 'food-changed': 'refreshFood' };
    refreshFood(): void { /* rendering again is enough */ }

    async getStats(): Promise<Stat[]> {
        const [day, needs] = await Promise.all([dayTotals(), dailyNeeds()]);
        return [
            Stat.make('Calories aujourd\'hui', `${fr(day.kcal)} kcal`).description(left(day.kcal, needs.kcal, 'kcal')),
            Stat.make('Protéines', `${fr(day.protein)} g`).description(left(day.protein, needs.protein, 'g')),
            Stat.make('Glucides', `${fr(day.carbs)} g`).description(left(day.carbs, needs.carbs, 'g')),
            Stat.make('Lipides', `${fr(day.fat)} g`).description(left(day.fat, needs.fat, 'g')),
        ];
    }
}

const amount = (value: number | null, unit: string) => (value === null || value === undefined ? '—' : `${fr(Number(value))} ${unit}`);

/** What was eaten today, meal by meal, with an edit and a delete action on each line. */
export class FoodLogTable extends TableWidget {
    static heading = 'Aujourd\'hui';
    static icon = 'o-list-bullet';
    static columnSpan: any = 'full';
    static isLazy = false;
    static listeners = { 'food-changed': 'refreshFood' };
    refreshFood(): void { /* rendering again is enough */ }

    getDataAdapterForTable() {
        return new ObjectionAdapter(FoodEntry, { modify: (query) => { query.where('user_id', uid()).where('date', today()); } });
    }

    table(table: Table<FoodEntry>): Table<FoodEntry> {
        return table
            .paginated(false)
            .defaultSort((query: any) => query.orderByRaw(`case meal ${Meal.values().map((meal, index) => `when '${meal}' then ${index}`).join(' ')} else 9 end`).orderBy('id'))
            .emptyStateHeading('Rien de noté aujourd\'hui')
            .emptyStateDescription('Ajoute ce que tu manges, ou décris un repas et laisse l\'IA l\'estimer')
            .emptyStateIcon('o-list-bullet')
            .columns([
                TextColumn.make<FoodEntry>('meal').label('Repas').badge().color('gray').placeholder('—')
                    .formatStateUsing(({ state }: any) => Meal.getLabel(String(state)) ?? String(state ?? '')),
                TextColumn.make<FoodEntry>('label').label('Aliment').weight('medium').wrap()
                    .description((record) => (record.estimated ? 'Estimé par l\'IA' : (record as any).food_ref?.startsWith('ciqual:') ? 'Valeurs Ciqual' : null)),
                TextColumn.make<FoodEntry>('kcal').label('kcal').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => amount(record.kcal, '')),
                TextColumn.make<FoodEntry>('protein').label('Protéines').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => amount(record.protein, 'g')),
                TextColumn.make<FoodEntry>('carbs').label('Glucides').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => amount(record.carbs, 'g')),
                TextColumn.make<FoodEntry>('fat').label('Lipides').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => amount(record.fat, 'g')),
            ])
            .recordActions([
                Action.make('editFood').label('Modifier').icon('o-pencil-square').iconButton().color('gray')
                    .modalHeading('Modifier')
                    .schema(foodFields())
                    .fillForm(({ record }: any) => ({ meal: record.meal, label: record.label, kcal: record.kcal, protein: record.protein, carbs: record.carbs, fat: record.fat }))
                    .action(async ({ record, data }: any) => {
                        const number = (value: unknown) => (value === null || value === undefined || value === '' ? null : Number(value));
                        await mine('food_entries').where('id', record.id).update({ meal: data.meal || null, label: String(data.label).slice(0, 120), kcal: number(data.kcal), protein: number(data.protein), carbs: number(data.carbs), fat: number(data.fat), estimated: false });
                        this.dispatch('food-changed');
                    }),
                Action.make('deleteFood').label('Supprimer').icon('o-trash').iconButton().color('danger')
                    .action(async ({ record }: any) => {
                        await deleteFood(Number(record.id));
                        Notification.make().title('Retiré du journal').send();
                        this.dispatch('food-changed');
                    }),
            ]);
    }
}

/** Fields of a food line (add and edit). */
export function foodFields() {
    return [
        Select.make('meal').label('Repas').options(Meal).searchable(false),
        TextInput.make('label').label('Aliment ou plat').required().maxLength(120).placeholder('Riz, poulet, brocolis'),
        TextInput.make('kcal').label('Calories').integer().minValue(0).maxValue(5000).suffix('kcal').inputMode('numeric'),
        TextInput.make('protein').label('Protéines').numeric().minValue(0).maxValue(400).suffix('g').inputMode('decimal'),
        TextInput.make('carbs').label('Glucides').numeric().minValue(0).maxValue(800).suffix('g').inputMode('decimal'),
        TextInput.make('fat').label('Lipides').numeric().minValue(0).maxValue(400).suffix('g').inputMode('decimal'),
    ];
}

/** The meal of the moment, to prefill the forms. */
export function currentMeal(date = new Date()): string {
    const hour = Number(new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', hour12: false, timeZone: process.env.APP_TIMEZONE ?? 'Europe/Paris' }).format(date));
    return hour < 10 ? 'petit_dejeuner' : hour < 15 ? 'dejeuner' : hour < 18 ? 'collation' : 'diner';
}

const kcalOf = (v: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null }) =>
    `${v.kcal === null ? '? kcal' : `${fr(v.kcal)} kcal`} · P ${v.protein === null ? '?' : fr(v.protein)} g · G ${v.carbs === null ? '?' : fr(v.carbs)} g · L ${v.fat === null ? '?' : fr(v.fat)} g`;

/** "Ajouter un aliment": search the Ciqual table, own foods and recipes, pick a quantity in grams or in portions. */
export function addFoodAction(done: () => void): Action {
    return Action.make('addFood').label('Ajouter un aliment').icon('o-plus').color('primary')
        .modalHeading('Ajouter un aliment')
        .modalDescription('Cherche dans la table Ciqual de l\'Anses (3 500 aliments), dans tes aliments et dans tes recettes. Les valeurs sont calculées pour ta quantité.')
        .schema([
            Select.make('meal').label('Repas').options(Meal).searchable(false),
            Select.make('food_ref').label('Aliment ou recette').required()
                .placeholder('Tape « omelette », « riz cuit », « banane »…')
                .getSearchResultsUsing((search: string) => searchFoods(search))
                .getOptionLabelUsing((value: unknown) => choiceLabel(String(value)))
                .live()
                .afterStateUpdated(async ({ state, set }: any) => {
                    const choice = state ? await foodChoice(String(state)) : null;
                    if (!choice) return;
                    // A recipe is counted in servings; a food with a usual portion in that portion; otherwise 100 g.
                    if (choice.kind === 'recipe') { set('unit', 'serving'); set('quantity', 1); }
                    else if (choice.portions.length) { set('unit', choice.portions[0].key); set('quantity', 1); }
                    else { set('unit', 'g'); set('quantity', 100); }
                }),
            TextInput.make('quantity').label('Quantité').numeric().minValue(0.1).maxValue(5000).required().inputMode('decimal')
                .live({ debounce: 400 })
                .helperText(async ({ get }: any) => {
                    const choice = get('food_ref') ? await foodChoice(String(get('food_ref'))) : null;
                    if (!choice || !(Number(get('quantity')) > 0)) return 'Choisis un aliment pour voir ce qu\'il apporte.';
                    return kcalOf(amountOf(choice, Number(get('quantity')), String(get('unit') ?? 'g')).values);
                }),
            Select.make('unit').label('Unité').required().searchable(false).selectablePlaceholder(false)
                .options(async ({ get }: any) => {
                    const choice = get('food_ref') ? await foodChoice(String(get('food_ref'))) : null;
                    return choice ? unitsFor(choice) : { g: 'g' };
                })
                .live(),
        ])
        .fillForm(() => ({ meal: currentMeal(), unit: 'g', quantity: 100 }))
        .modalSubmitActionLabel('Ajouter')
        .action(async ({ data }: any) => {
            try {
                const added = await addChoice({ ref: String(data.food_ref), quantity: Number(data.quantity), unit: String(data.unit ?? 'g'), meal: data.meal || null });
                Notification.make().success().title('Ajouté au journal').body(`${added.label} : ${kcalOf(added.values)}`).send();
                done();
            } catch (error) {
                Notification.make().danger().title(error instanceof Error ? error.message : 'Ajout impossible').send();
            }
        });
}

/** "Récents": what was already eaten, added again in one go (same quantities and values). */
export function recentAction(done: () => void, recents: Awaited<ReturnType<typeof recentFoods>>): Action {
    return Action.make('recentFoods').label('Récents').icon('o-clock').color('gray')
        .modalHeading('Remettre des aliments récents')
        .modalDescription('Coche ce que tu as encore mangé : mêmes quantités, mêmes valeurs.')
        .schema([
            Select.make('meal').label('Repas').options(Meal).searchable(false).placeholder('Le même qu\'avant'),
            CheckboxList.make('ids').hiddenLabel().required()
                .options(Object.fromEntries(recents.map((row) => [String(row.id), `${row.label} · ${row.kcal === null ? '? kcal' : `${fr(row.kcal)} kcal`}`])))
                .columns(1),
        ])
        .fillForm(() => ({ meal: currentMeal() }))
        .modalSubmitActionLabel('Ajouter')
        .action(async ({ data }: any) => {
            const count = await addAgain((data.ids ?? []).map(Number), data.meal || null);
            Notification.make().success().title(count > 1 ? `${count} aliments ajoutés` : 'Ajouté au journal').send();
            done();
        });
}

/** "Copier un jour": the same meals as another day (yesterday by default). */
export function copyDayAction(done: () => void): Action {
    return Action.make('copyDay').label('Copier un jour').icon('o-document-duplicate').color('gray')
        .modalHeading('Copier les repas d\'un autre jour')
        .schema([
            DatePicker.make('from').label('Jour à copier').required().native().maxDate(today()),
            CheckboxList.make('meals').label('Repas').options(Meal).columns(2).helperText('Rien de coché : toute la journée.'),
        ])
        .fillForm(() => ({ from: new Date(Date.now() - 86400000).toISOString().slice(0, 10), meals: [] }))
        .modalSubmitActionLabel('Copier pour aujourd\'hui')
        .action(async ({ data }: any) => {
            const count = await copyDay(String(data.from).slice(0, 10), data.meals ?? []);
            Notification.make()[count ? 'success' : 'warning']().title(count ? `${count} ligne(s) copiée(s)` : 'Rien à copier ce jour-là').send();
            if (count) done();
        });
}