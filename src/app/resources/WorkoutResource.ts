import { ObjectionAdapter } from '@navette-js/database';
import { routineOptions } from '../../options.ts';
import { DateTimePicker, Select, Textarea, TextInput } from '@navette-js/forms';
import { Action } from '@navette-js/actions';
import { DeleteBulkAction, EditAction, Notification, Resource, Tab } from '@navette-js/panels';
import { archiveWorkouts, freshStart, restoreWorkouts } from '../../cleanup.ts';
import { markdownToHtml, raw, sanitizeHtml } from '@navette-js/support';
import { coachEnabled, reviewWorkout } from '../../coach.ts';
import { reviewHtml, workoutFacts } from '../../review.ts';
import { AiLimitError } from '../../quota.ts';
import { Section, type Schema } from '@navette-js/schemas';
import { TextColumn, type Table } from '@navette-js/tables';
import { db, mine, own } from '../../database.ts';
import { Workout } from '../../models/gym.ts';
import { uid } from '../../context.ts';
import { WorkoutSetsRelationManager } from '../relations/WorkoutSetsRelationManager.ts';

function duration(record: Workout): string {
    if (!record.ended_at) return 'En cours';
    const minutes = Math.round((Date.parse(record.ended_at.replace(' ', 'T')) - Date.parse(record.started_at.replace(' ', 'T'))) / 60000);
    return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
}

export class WorkoutResource extends Resource {
    static slug = 'historique';
    static modelLabel = 'séance';
    static pluralModelLabel = 'séances';
    static navigationLabel = 'Historique';
    static navigationIcon = 'o-calendar-days';
    static navigationGroup = 'Entraînement';
    static navigationSort = 20;
    static recordTitleAttribute = 'name';
    static relations = [WorkoutSetsRelationManager];
    static adapter = new ObjectionAdapter(Workout, {
        modify: (query) => {
            query.where('workouts.user_id', uid()).select(
                'workouts.*',
                mine('workout_sets').count('*').whereRaw('workout_sets.workout_id = workouts.id').where('is_warmup', false).as('set_count'),
                mine('workout_sets').sum(db.raw('coalesce(weight, 0) * coalesce(reps, 0)')).whereRaw('workout_sets.workout_id = workouts.id').where('is_warmup', false).as('volume'),
            );
        },
    });

    static tabs(): Record<string, Tab> {
        return {
            '': Tab.make('Actives').icon('o-calendar-days').query((query) => { query.whereNull('workouts.archived_at'); }),
            archived: Tab.make('Archivées').icon('o-archive-box').query((query) => { query.whereNotNull('workouts.archived_at'); }),
        };
    }

    /** "Fresh start": archives the whole history and the current rotation; everything can be restored. */
    static listHeaderActions = () => [
        Action.make('freshStart').label('Repartir de zéro').icon('o-arrow-path').color('gray')
            .requiresConfirmation()
            .modalHeading('Repartir sur une base saine ?')
            .modalDescription('Tout l\'historique et toutes les séances types actuelles sont archivés : ils ne comptent plus dans le tableau de bord, les records, les charges suggérées ni pour le coach. Rien n\'est supprimé : tu peux tout restaurer depuis les onglets « Archivées ».')
            .modalSubmitActionLabel('Tout archiver')
            .action(async () => {
                const r = await freshStart();
                Notification.make().success().title('Nouveau départ').body(`${r.workouts} séance(s) et ${r.routines} séance(s) type archivées.`).send();
            }),
    ];

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Séance')
                .schema([
                    TextInput.make('name').label('Nom').maxLength(120),
                    Select.make('routine_id').label('Séance type').options(() => routineOptions(), { searchOnServer: false }),
                    DateTimePicker.make('started_at').label('Début').required().default(() => new Date().toISOString().slice(0, 16)),
                    DateTimePicker.make('ended_at').label('Fin'),
                    Textarea.make('notes').label('Notes (forme, sommeil, douleurs…)').rows(3).columnSpanFull(),
                ])
                .columns(2)
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<Workout>): Table<Workout> {
        return table
            .columns([
                TextColumn.make<Workout>('started_at').label('Date').dateTime('d/m/Y · H:i').sortable(),
                TextColumn.make<Workout>('name').label('Séance').searchable().weight('medium').placeholder('Séance libre'),
                TextColumn.make<Workout>('ended_at').label('Durée').formatStateUsing(({ record }) => duration(record)),
                TextColumn.make<Workout>('set_count').label('Séries'),
                TextColumn.make<Workout>('volume').label('Volume')
                    .formatStateUsing(({ record }) => `${Math.round(Number(record.volume ?? 0)).toLocaleString('fr-FR')} kg`),
            ])
            .defaultSort('started_at', 'desc')
            .recordActions([
                EditAction.make(),
                Action.make('archive').label('Archiver').icon('o-archive-box').color('gray')
                    .visible(({ record }: any) => Boolean(record?.ended_at) && !record?.archived_at)
                    .requiresConfirmation()
                    .modalDescription('Elle ne comptera plus dans tes statistiques ni pour le coach. Tu pourras la restaurer.')
                    .action(async ({ record }: any) => { await archiveWorkouts([record.id]); Notification.make().success().title('Séance archivée').send(); }),
                Action.make('restore').label('Restaurer').icon('o-arrow-uturn-left').color('success')
                    .visible(({ record }: any) => Boolean(record?.archived_at))
                    .action(async ({ record }: any) => { await restoreWorkouts([record.id]); Notification.make().success().title('Séance restaurée').send(); }),
                Action.make('review').label('Bilan IA').icon('o-sparkles').color('gray')
                    .visible(({ record }: any) => coachEnabled() && Boolean(record?.ended_at))
                    .modalHeading('Bilan du coach')
                    .modalContent(async ({ record }: any) => {
                        const workout = await mine('workouts').where('id', record.id).first('ai_summary');
                        return workout?.ai_summary ? raw(reviewHtml(workout.ai_summary, await workoutFacts(record.id))) : 'Pas encore de bilan : clique sur « Générer »';
                    })
                    .modalSubmitActionLabel('Générer à nouveau')
                    .action(async ({ record }: any) => {
                        try {
                            await reviewWorkout(record.id);
                            Notification.make().success().title('Bilan prêt : rouvre « Bilan IA »').send();
                        } catch (error) {
                            console.error('Bilan IA :', error);
                            Notification.make().danger().title("Le coach n'a pas pu faire le bilan").body(error instanceof AiLimitError ? error.message : null).send();
                        }
                    }),
            ])
            .groupedBulkActions([
                Action.make('archiveSelected').label('Archiver').icon('o-archive-box').requiresConfirmation()
                    .action(async ({ livewire }: any) => {
                        const n = await archiveWorkouts((await livewire.getSelectedRecordKeys()).map(Number));
                        livewire.deselectAllTableRecords();
                        Notification.make().success().title(`${n} séance(s) archivée(s)`).send();
                    }),
                Action.make('restoreSelected').label('Restaurer').icon('o-arrow-uturn-left')
                    .action(async ({ livewire }: any) => {
                        const n = await restoreWorkouts((await livewire.getSelectedRecordKeys()).map(Number));
                        livewire.deselectAllTableRecords();
                        Notification.make().success().title(`${n} séance(s) restaurée(s)`).send();
                    }),
                DeleteBulkAction.make(),
            ]);
    }
}
