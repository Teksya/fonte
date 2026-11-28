import { Block } from '../editable.ts';
import { ObjectionAdapter } from '@navette-js/database';
import { TableWidget } from '@navette-js/panels';
import { TextColumn, type Table } from '@navette-js/tables';
import { db, mine, own } from '../../database.ts';
import { kg } from '../../gym.ts';
import { WorkoutSet } from '../../models/gym.ts';
import { recentRecords } from '../../stats.ts';
import { uid } from '../../context.ts';

// Sets of the last 30 days that beat the best estimated 1RM of their exercise.
export class RecordsTable extends Block(TableWidget, 'records') {
    static heading = 'Records, 30 derniers jours';
    static icon = 'o-trophy';
    static columnSpan: any = 'full';
    _ids: number[] = [];

    async boot(): Promise<void> {
        await super.boot();
        this._ids = (await recentRecords(30)).map((row: any) => row.id);
    }

    getDataAdapterForTable() {
        const ids = this._ids;
        return new ObjectionAdapter(WorkoutSet, {
            modify: (query) => {
                query.where('workout_sets.user_id', uid()).whereIn('workout_sets.id', ids)
                    .select('workout_sets.*', mine('exercises').select('name').whereRaw('exercises.id = workout_sets.exercise_id').as('exercise_name'));
            },
        });
    }

    table(table: Table<WorkoutSet>): Table<WorkoutSet> {
        return table
            .defaultPaginationPageOption(5)
            .defaultSort('done_at', 'desc')
            .emptyStateHeading('Pas encore de record')
            .emptyStateDescription('Ils apparaissent dès que tu bats ton 1RM estimé')
            .columns([
                TextColumn.make<WorkoutSet>('exercise_name').label('Exercice').weight('medium')
                    .description((record) => `${kg(record.weight)} × ${record.reps}`),
                TextColumn.make<WorkoutSet>('e1rm').label('1RM estimé').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => kg(record.e1rm)),
                TextColumn.make<WorkoutSet>('done_at').label('Date').date('d/m').sortable(),
            ]);
    }
}

/** Same block on half of the dashboard's width. */
export class RecordsTableHalf extends RecordsTable {
    static columnSpan: any = 1;
}
