// "Mes recettes": the dishes made often (an omelette of 2 eggs, an overnight oats), from the Ciqual table and own foods.
// Added to the food log in one tap, by servings.
import { Action } from '@navette-js/actions';
import { ObjectionAdapter } from '@navette-js/database';
import { Repeater, Select, Textarea, TextInput } from '@navette-js/forms';
import { DeleteBulkAction, EditAction, Notification, Resource } from '@navette-js/panels';
import { Section, type Schema } from '@navette-js/schemas';
import { TextColumn, type Table } from '@navette-js/tables';
import { uid } from '../../context.ts';
import { Meal } from '../../enums.ts';
import { addChoice, amountOf, choiceLabel, foodChoice, recipeTotals, searchFoods, type Values } from '../../foods.ts';
import { Recipe } from '../../models/gym.ts';
import { currentMeal } from '../widgets/NutritionWidgets.ts';

const fr = (n: number | null) => (n === null ? '?' : Math.round(n).toLocaleString('fr-FR'));
const summary = (v: Values) => `${fr(v.kcal)} kcal · P ${fr(v.protein)} g · G ${fr(v.carbs)} g · L ${fr(v.fat)} g`;

/** Totals of the recipe being typed: the ingredients of the form, not yet saved. */
async function draftTotals(items: unknown, servings: unknown): Promise<string> {
    const total: Values = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    let count = 0;
    for (const item of Object.values((items ?? {}) as Record<string, any>)) {
        const choice = item?.food_ref ? await foodChoice(String(item.food_ref)) : null;
        if (!choice || !(Number(item.grams) > 0)) continue;
        const part = amountOf(choice, Number(item.grams), 'g').values;
        for (const key of ['kcal', 'protein', 'carbs', 'fat'] as const) total[key] = (total[key] ?? 0) + (part[key] ?? 0);
        count++;
    }
    if (!count) return 'Ajoute des ingrédients pour voir les valeurs.';
    const n = Math.max(0.5, Number(servings) || 1);
    const per = Object.fromEntries(Object.entries(total).map(([key, value]) => [key, (value ?? 0) / n])) as Values;
    return n === 1 ? `Total : ${summary(total)}` : `Par portion : ${summary(per)} (total ${fr(total.kcal)} kcal)`;
}

export class RecipeResource extends Resource {
    static slug = 'recettes';
    static modelLabel = 'recette';
    static pluralModelLabel = 'mes recettes';
    static navigationLabel = 'Mes recettes';
    static navigationIcon = 'o-book-open';
    static navigationGroup = 'Nutrition';
    static navigationSort = 2;
    static recordTitleAttribute = 'name';
    static adapter = new ObjectionAdapter(Recipe, { modify: (query) => { query.where('recipes.user_id', uid()); } });

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Recette')
                .schema([
                    TextInput.make('name').label('Nom').required().maxLength(120).placeholder('Omelette 2 œufs, porridge du matin…'),
                    TextInput.make('servings').label('Nombre de portions').numeric().minValue(0.5).maxValue(50).default(1).required().inputMode('decimal')
                        .live({ onBlur: true })
                        .helperText(async ({ get }: any) => draftTotals(get('items'), get('servings'))),
                    Textarea.make('notes').label('Notes').rows(2).columnSpanFull(),
                ])
                .columns(2)
                .columnSpanFull(),
            Section.make('Ingrédients')
                .description('Les quantités telles que tu les mets dans la recette : œufs crus, pâtes crues ou cuites selon l\'aliment choisi.')
                .schema([
                    Repeater.make('items')
                        .hiddenLabel()
                        .relationship()
                        .orderColumn('sort')
                        .addActionLabel('Ajouter un ingrédient')
                        .live()
                        .schema([
                            Select.make('food_ref').label('Aliment').required().columnSpan(3)
                                .placeholder('Tape « oeuf », « beurre »…')
                                .getSearchResultsUsing((search: string) => searchFoods(search, { recipes: false }))
                                .getOptionLabelUsing((value: unknown) => (String(value).startsWith('recipe:') ? null : choiceLabel(String(value)))),
                            TextInput.make('grams').label('Quantité').numeric().minValue(0.1).maxValue(5000).suffix('g').required().inputMode('decimal')
                                .live({ onBlur: true }),
                        ])
                        .columns(4)
                        .columnSpanFull(),
                ])
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<Recipe>): Table<Recipe> {
        return table
            .emptyStateHeading('Pas encore de recette')
            .emptyStateDescription('Crée les plats que tu manges souvent : ils s\'ajoutent ensuite au journal en un geste')
            .columns([
                TextColumn.make<Recipe>('name').label('Recette').searchable().sortable().weight('medium')
                    .description((record) => (Number(record.servings) === 1 ? '1 portion' : `${String(record.servings).replace('.', ',')} portions`)),
                TextColumn.make<Recipe>('id').label('Par portion').fontFamily('mono')
                    .getStateUsing(async ({ record }: any) => { const totals = await recipeTotals(record.id); return totals ? summary(totals.perServing) : '—'; }),
            ])
            .defaultSort('name')
            .recordActions([
                Action.make('log').label('Ajouter au journal').icon('o-plus').color('primary')
                    .modalHeading(({ record }: any) => `Ajouter « ${record?.name ?? ''} »`)
                    .schema([
                        Select.make('meal').label('Repas').options(Meal).searchable(false),
                        TextInput.make('quantity').label('Portions').numeric().minValue(0.25).maxValue(20).required().inputMode('decimal'),
                    ])
                    .fillForm(() => ({ meal: currentMeal(), quantity: 1 }))
                    .modalSubmitActionLabel('Ajouter')
                    .action(async ({ record, data }: any) => {
                        const added = await addChoice({ ref: `recipe:${record.id}`, quantity: Number(data.quantity), unit: 'serving', meal: data.meal || null });
                        Notification.make().success().title('Ajouté au journal').body(`${added.label} : ${summary(added.values)}`).send();
                    }),
                EditAction.make(),
            ])
            .groupedBulkActions([DeleteBulkAction.make()]);
    }
}
