import { ObjectionAdapter, type DataAdapter } from '@navette-js/database';
import { exerciseOptions } from '../../options.ts';
import { Select, TextInput, Toggle } from '@navette-js/forms';
import { CreateAction, DeleteAction, DeleteBulkAction, EditAction, RelationManager } from '@navette-js/panels';
import type { Schema } from '@navette-js/schemas';
import { IconColumn, TextColumn, type Table } from '@navette-js/tables';
import { db, mine, own } from '../../database.ts';
import { e1rm, kg, now } from '../../gym.ts';
import { WorkoutSet } from '../../models/gym.ts';
import { Muscle } from '../../enums.ts';
import { uid } from '../../context.ts';

export class WorkoutSetsRelationManager extends RelationManager {
    static relationship = 'sets';
    static title = 'Séries';
    static modelLabel = 'série';
    static pluralModelLabel = 'séries';

    static adapterFor(ownerKey: string): DataAdapter {
        return new ObjectionAdapter(WorkoutSet, {
            modify: (query) => {
                query.where('workout_sets.workout_id', ownerKey).where('workout_sets.user_id', uid())
                    .select('workout_sets.*', mine('exercises').select('name').whereRaw('exercises.id = workout_sets.exercise_id').as('exercise_name'));
            },
        });
    }

    static form(schema: Schema): Schema {
        return schema.components([
            Select.make('exercise_id').label('Exercice').options(() => exerciseOptions({ includeArchived: true }), { searchOnServer: false }).searchable()
                .required().columnSpanFull(),
            TextInput.make('weight').label('Charge').numeric().step(0.25).suffix('kg'),
            TextInput.make('reps').label('Répétitions').integer().minValue(0),
            TextInput.make('rpe').label('RPE').numeric().step(0.5).minValue(1).maxValue(10),
            TextInput.make('set_number').label('N° de série').integer().minValue(1).default(1),
            Toggle.make('is_warmup').label('Échauffement'),
        ]).columns(2);
    }

    /** Keeps e1rm and done_at in step with the edited values. */
    static prepare(data: Record<string, any>): Record<string, any> {
        return { ...data, e1rm: data.is_warmup ? null : e1rm(Number(data.weight), Number(data.reps)) || null, done_at: data.done_at ?? now() };
    }

    static table(table: Table): Table {
        return table
            .columns([
                TextColumn.make('exercise_name').label('Exercice').weight('medium'),
                TextColumn.make('set_number').label('Série'),
                TextColumn.make('weight').label('Charge').formatStateUsing(({ record }: any) => kg(record.weight)),
                TextColumn.make('reps').label('Reps'),
                TextColumn.make('rpe').label('RPE').placeholder('—'),
                TextColumn.make('e1rm').label('1RM estimé').formatStateUsing(({ record }: any) => (record.e1rm ? kg(record.e1rm) : '—')),
                IconColumn.make('is_warmup').label('Échauff.').boolean(),
            ])
            .defaultSort('exercise_order')
            .headerActions([CreateAction.make().mutateDataUsing((data) => WorkoutSetsRelationManager.prepare(data))])
            .recordActions([EditAction.make().mutateDataUsing((data) => WorkoutSetsRelationManager.prepare(data)), DeleteAction.make()])
            .groupedBulkActions([DeleteBulkAction.make()]);
    }
}
