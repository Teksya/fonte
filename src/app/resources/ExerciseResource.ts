import { ObjectionAdapter } from '@navette-js/database';
import { Select, Textarea, TextInput, Toggle } from '@navette-js/forms';
import { DeleteBulkAction, Resource, Tab } from '@navette-js/panels';
import { Section, type Schema } from '@navette-js/schemas';
import { ImageColumn, SelectFilter, TextColumn, type Table } from '@navette-js/tables';
import { db, mine, own } from '../../database.ts';
import { Equipment, imageUrl, Level, Muscle, SetKind } from '../../enums.ts';
import { kg } from '../../gym.ts';
import { uid } from '../../context.ts';
import { Exercise } from '../../models/gym.ts';

export class ExerciseResource extends Resource {
    static slug = 'exercices';
    static modelLabel = 'exercice';
    static pluralModelLabel = 'exercices';
    static navigationIcon = 'o-bolt';
    static navigationGroup = 'Bibliothèque';
    static navigationSort = 10;
    static recordTitleAttribute = 'name';
    static adapter = new ObjectionAdapter(Exercise, {
        // Records of each exercise, computed from the logged work sets.
        modify: (query) => {
            query.where('exercises.user_id', uid()).select(
                'exercises.*',
                mine('workout_sets').max('e1rm').whereRaw('workout_sets.exercise_id = exercises.id').where('is_warmup', false).where('workout_sets.is_archived', false).as('best_e1rm'),
                mine('workout_sets').max('weight').whereRaw('workout_sets.exercise_id = exercises.id').where('is_warmup', false).where('workout_sets.is_archived', false).as('best_weight'),
                mine('workout_sets').max('done_at').whereRaw('workout_sets.exercise_id = exercises.id').where('workout_sets.is_archived', false).as('last_done_at'),
            );
        },
    });

    static tabs(): Record<string, Tab> {
        return {
            '': Tab.make('Actifs').query((query) => { query.where('exercises.is_archived', false); }),
            archived: Tab.make('Archivés').query((query) => { query.where('exercises.is_archived', true); }),
        };
    }

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Exercice')
                .schema([
                    TextInput.make('name').label('Nom').required().maxLength(120),
                    Select.make('muscle').label('Muscle principal').options(Muscle).searchable().required(),
                    Select.make('equipment').label('Matériel').options(Equipment).default('barre').required(),
                    Select.make('kind').label('Type de série').options(SetKind).default('weight').required(),
                    Select.make('level').label('Niveau').options(Level).default('debutant').required(),
                ])
                .columns(2)
                .columnSpanFull(),
            Section.make('Progression par défaut')
                .description('Double progression : quand toutes les séries atteignent le haut de la fourchette, la charge suggérée monte de l\'incrément.')
                .schema([
                    TextInput.make('rep_min').label('Répétitions min').integer().minValue(1).default(8).required(),
                    TextInput.make('rep_max').label('Répétitions max').integer().minValue(1).default(12).required(),
                    TextInput.make('increment_kg').label('Incrément').numeric().step(0.25).minValue(0).suffix('kg').default(2.5).required(),
                    TextInput.make('rest_seconds').label('Repos').integer().minValue(0).step(15).suffix('s').default(120).required(),
                ])
                .columns(4)
                .columnSpanFull(),
            Section.make('Consignes et photo')
                .schema([
                    Textarea.make('howto').label('Comment faire').placeholder('Les 2 ou 3 points clés de la technique.').rows(3).columnSpanFull(),
                    TextInput.make('image_key').label('Photo (free-exercise-db)')
                        .hintIcon('o-information-circle', "Identifiant d'un exercice de la base libre free-exercise-db, par exemple Barbell_Squat. Le Coach IA peut le trouver pour toi.")
                        .placeholder('Barbell_Squat').maxLength(120),
                ])
                .columnSpanFull(),
            Section.make('Notes')
                .schema([
                    Textarea.make('notes').label('Réglages, consignes').placeholder('Siège cran 4, prise serrée…').rows(3).columnSpanFull(),
                    Toggle.make('is_archived').label('Archivé (masqué des choix)'),
                ])
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<Exercise>): Table<Exercise> {
        return table
            .columns([
                ImageColumn.make<Exercise>('image_key').label('').state((record) => imageUrl(record.image_key)).imageHeight(44).square(),
                TextColumn.make<Exercise>('name').label('Exercice').searchable().sortable().weight('medium')
                    .description((record) => Equipment.getLabel(record.equipment) ?? ''),
                TextColumn.make<Exercise>('muscle').label('Muscle').badge().sortable().enum(Muscle),
                TextColumn.make<Exercise>('level').label('Niveau').badge().sortable().enum(Level),
                TextColumn.make<Exercise>('best_e1rm').label('1RM estimé').formatStateUsing(({ record }) => kg(record.best_e1rm)),
                TextColumn.make<Exercise>('best_weight').label('Charge max').formatStateUsing(({ record }) => kg(record.best_weight)),
                TextColumn.make<Exercise>('rep_min').label('Fourchette')
                    .formatStateUsing(({ record }) => `${record.rep_min}–${record.rep_max} reps`),
                TextColumn.make<Exercise>('last_done_at').label('Dernière fois').since().placeholder('Jamais'),
            ])
            .defaultSort('name')
            .filters([SelectFilter.make('muscle').label('Muscle').options(Muscle), SelectFilter.make('level').label('Niveau').options(Level), SelectFilter.make('equipment').label('Matériel').options(Equipment)])
            .groupedBulkActions([DeleteBulkAction.make()]);
    }
}
