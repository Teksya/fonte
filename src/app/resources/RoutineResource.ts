import { Action } from '@navette-js/actions';
import { exerciseOptions } from '../../options.ts';
import { programAction } from '../programAction.ts';
import { ObjectionAdapter } from '@navette-js/database';
import { Repeater, Select, Textarea, TextInput } from '@navette-js/forms';
import { DeleteBulkAction, EditAction, Notification, Resource, Tab } from '@navette-js/panels';
import { archiveRoutines, restoreRoutines } from '../../cleanup.ts';
import { Section, type Schema } from '@navette-js/schemas';
import { TextColumn, type Table } from '@navette-js/tables';
import { db, mine, own } from '../../database.ts';
import { MUSCLES } from '../../gym.ts';
import { Routine, RoutineExercise } from '../../models/gym.ts';
import { Muscle } from '../../enums.ts';
import { uid } from '../../context.ts';

export class RoutineResource extends Resource {
    static slug = 'programmes';
    static modelLabel = 'séance type';
    static pluralModelLabel = 'programmes';
    static navigationLabel = 'Programmes';
    static navigationIcon = 'o-queue-list';
    static navigationGroup = 'Bibliothèque';
    static navigationSort = 20;
    static recordTitleAttribute = 'name';
    static adapter = new ObjectionAdapter(Routine, {
        modify: (query) => {
            query.where('routines.user_id', uid()).select(
                'routines.*',
                mine('routine_exercises').count('*').whereRaw('routine_exercises.routine_id = routines.id').as('exercise_count'),
                mine('routine_exercises').sum('sets').whereRaw('routine_exercises.routine_id = routines.id').as('set_count'),
                mine('workouts').max('started_at').whereRaw('workouts.routine_id = routines.id').as('last_done_at'),
            );
        },
    });

    static tabs(): Record<string, Tab> {
        return {
            '': Tab.make('Rotation actuelle').icon('o-arrow-path').query((query) => { query.whereNull('routines.archived_at'); }),
            archived: Tab.make('Archivées').icon('o-archive-box').query((query) => { query.whereNotNull('routines.archived_at'); }),
        };
    }

    /** "New rotation": archives every active routine, to start a new program on a clean base. */
    static listHeaderActions = () => [
        programAction(),
        Action.make('newRotation').label('Nouvelle rotation').icon('o-sparkles').color('gray')
            .requiresConfirmation()
            .modalHeading('Commencer une nouvelle rotation ?')
            .modalDescription('Toutes les séances types actuelles passent dans « Archivées » : elles ne sont plus proposées sur la page Séance, mais tu peux les restaurer à tout moment. Ton historique n\'est pas touché.')
            .modalSubmitActionLabel('Archiver la rotation actuelle')
            .action(async () => {
                const ids = (await mine('routines').whereNull('archived_at').pluck('id')).map(Number);
                const count = await archiveRoutines(ids);
                Notification.make().success().title(`${count} séance(s) type archivée(s)`).body('Crée tes nouvelles séances, ou demande-les au Coach IA.').send();
            }),
    ];

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Séance type')
                .schema([
                    TextInput.make('name').label('Nom').placeholder('Push A, Jambes, Haut du corps…').required().maxLength(120),
                    TextInput.make('sort').label('Ordre dans la rotation').integer().default(0),
                    Textarea.make('notes').label('Notes').rows(2).columnSpanFull(),
                ])
                .columns(2)
                .columnSpanFull(),
            Section.make('Exercices')
                .description('Laisse vide la fourchette ou le repos pour reprendre ceux de l\'exercice. Même lettre de superset = enchaînés sans repos.')
                .schema([
                    Repeater.make('items')
                        .hiddenLabel()
                        .relationship()
                        .orderColumn('sort')
                        .addActionLabel('Ajouter un exercice')
                        .schema([
                            Select.make('exercise_id').label('Exercice').options(() => exerciseOptions(), { searchOnServer: false }).searchable()
                                .required().columnSpan(2),
                            TextInput.make('sets').label('Séries').integer().minValue(1).default(3).required(),
                            TextInput.make('rep_min').label('Reps min').integer().minValue(1),
                            TextInput.make('rep_max').label('Reps max').integer().minValue(1),
                            TextInput.make('rest_seconds').label('Repos (s)').integer().minValue(0),
                            TextInput.make('superset').label('Superset').placeholder('A, B…').maxLength(2),
                        ])
                        .columns(7)
                        .columnSpanFull(),
                ])
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<Routine>): Table<Routine> {
        return table
            .columns([
                TextColumn.make<Routine>('name').label('Séance').searchable().sortable().weight('medium'),
                TextColumn.make<Routine>('exercise_count').label('Exercices'),
                TextColumn.make<Routine>('set_count').label('Séries').placeholder('0'),
                TextColumn.make<Routine>('last_done_at').label('Dernière fois').since().placeholder('Jamais'),
                TextColumn.make<Routine>('archived_at').label('Archivée le').date('d/m/Y').placeholder('—').toggleable(true, { isToggledHiddenByDefault: true }),
            ])
            .defaultSort('sort')
            .recordActions([
                EditAction.make(),
                Action.make('archive').label('Archiver').icon('o-archive-box').color('gray')
                    .visible(({ record }: any) => !record?.archived_at)
                    .requiresConfirmation()
                    .modalDescription('Elle ne sera plus proposée sur la page Séance. Tu pourras la restaurer.')
                    .action(async ({ record }: any) => { await archiveRoutines([record.id]); Notification.make().success().title('Séance type archivée').send(); }),
                Action.make('restore').label('Restaurer').icon('o-arrow-uturn-left').color('success')
                    .visible(({ record }: any) => Boolean(record?.archived_at))
                    .action(async ({ record }: any) => { await restoreRoutines([record.id]); Notification.make().success().title('Séance type restaurée').send(); }),
            ])
            .groupedBulkActions([
                Action.make('archiveSelected').label('Archiver').icon('o-archive-box').requiresConfirmation()
                    .action(async ({ livewire }: any) => {
                        const n = await archiveRoutines((await livewire.getSelectedRecordKeys()).map(Number));
                        livewire.deselectAllTableRecords();
                        Notification.make().success().title(`${n} séance(s) type archivée(s)`).send();
                    }),
                Action.make('restoreSelected').label('Restaurer').icon('o-arrow-uturn-left')
                    .action(async ({ livewire }: any) => {
                        const n = await restoreRoutines((await livewire.getSelectedRecordKeys()).map(Number));
                        livewire.deselectAllTableRecords();
                        Notification.make().success().title(`${n} séance(s) type restaurée(s)`).send();
                    }),
                DeleteBulkAction.make(),
            ]);
    }
}
