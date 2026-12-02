// "Mes aliments": foods that are not in the Ciqual table (a protein powder, a product of the shop), typed from the label.
import { ObjectionAdapter } from '@navette-js/database';
import { TextInput } from '@navette-js/forms';
import { DeleteBulkAction, EditAction, Resource } from '@navette-js/panels';
import { Section, Text, type Schema } from '@navette-js/schemas';
import { TextColumn, type Table } from '@navette-js/tables';
import { uid } from '../../context.ts';
import { MyFood } from '../../models/gym.ts';

const per100 = (value: number | null, unit: string) => (value === null || value === undefined ? '—' : `${Math.round(Number(value) * 10) / 10} ${unit}`.replace('.', ','));

export class MyFoodResource extends Resource {
    static slug = 'mes-aliments';
    static modelLabel = 'aliment';
    static pluralModelLabel = 'mes aliments';
    static navigationLabel = 'Mes aliments';
    static navigationIcon = 'o-shopping-bag';
    static navigationGroup = 'Nutrition';
    static navigationSort = 3;
    static recordTitleAttribute = 'name';
    static adapter = new ObjectionAdapter(MyFood, { modify: (query) => { query.where('my_foods.user_id', uid()); } });

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Aliment')
                .description('Recopie l\'étiquette : les valeurs nutritionnelles pour 100 g (ou 100 ml).')
                .schema([
                    TextInput.make('name').label('Nom').required().maxLength(120).placeholder('Whey protéine vanille, pain complet Harrys…').columnSpanFull(),
                    TextInput.make('kcal').label('Énergie').numeric().minValue(0).maxValue(900).suffix('kcal / 100 g').required().inputMode('decimal'),
                    TextInput.make('protein').label('Protéines').numeric().minValue(0).maxValue(100).suffix('g / 100 g').required().inputMode('decimal'),
                    TextInput.make('carbs').label('Glucides').numeric().minValue(0).maxValue(100).suffix('g / 100 g').required().inputMode('decimal'),
                    TextInput.make('fat').label('Lipides').numeric().minValue(0).maxValue(100).suffix('g / 100 g').required().inputMode('decimal'),
                ])
                .columns(2)
                .columnSpanFull(),
            Section.make('Portion habituelle')
                .description('Facultatif : pour ajouter « 1 dose » ou « 1 barre » sans peser.')
                .schema([
                    TextInput.make('portion_label').label('Nom de la portion').maxLength(40).placeholder('1 dose, 1 barre, 1 tranche'),
                    TextInput.make('portion_grams').label('Poids de la portion').numeric().minValue(1).maxValue(2000).suffix('g').inputMode('decimal'),
                    Text.make('Une dose de whey pèse souvent 30 g : c\'est indiqué sur le pot.').color('gray').size('sm').columnSpanFull(),
                ])
                .columns(2)
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<MyFood>): Table<MyFood> {
        return table
            .emptyStateHeading('Pas encore d\'aliment à toi')
            .emptyStateDescription('La table Ciqual couvre les aliments de base. Ajoute ici les produits du commerce que tu prends souvent.')
            .columns([
                TextColumn.make<MyFood>('name').label('Aliment').searchable().sortable().weight('medium')
                    .description((record) => (record.portion_grams ? `${record.portion_label || '1 portion'} = ${per100(record.portion_grams, 'g')}` : null)),
                TextColumn.make<MyFood>('kcal').label('kcal / 100 g').fontFamily('mono').alignEnd().sortable().formatStateUsing(({ record }) => per100(record.kcal, '')),
                TextColumn.make<MyFood>('protein').label('Protéines').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => per100(record.protein, 'g')),
                TextColumn.make<MyFood>('carbs').label('Glucides').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => per100(record.carbs, 'g')),
                TextColumn.make<MyFood>('fat').label('Lipides').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => per100(record.fat, 'g')),
            ])
            .defaultSort('name')
            .recordActions([EditAction.make()])
            .groupedBulkActions([DeleteBulkAction.make()]);
    }
}
