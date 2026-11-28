// Nutrition page: the figures of the day against the needs, and the food log of the day.
import { Action } from '@navette-js/actions';
import { ObjectionAdapter } from '@navette-js/database';
import { TextInput } from '@navette-js/forms';
import { Select } from '@navette-js/forms';
import { Notification, Stat, StatsOverviewWidget, TableWidget } from '@navette-js/panels';
import { TextColumn, type Table } from '@navette-js/tables';
import { uid } from '../../context.ts';
import { Meal } from '../../enums.ts';
import { FoodEntry } from '../../models/gym.ts';
import { dailyNeeds, dayTotals, deleteFood } from '../../nutrition.ts';
import { today } from '../../protein.ts';
import { mine } from '../../database.ts';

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
                    .description((record) => (record.estimated ? 'Estimé par l\'IA' : null)),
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
