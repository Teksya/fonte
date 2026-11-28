import { Block } from '../editable.ts';
import { ObjectionAdapter } from '@navette-js/database';
import { TableWidget } from '@navette-js/panels';
import { TextColumn, type Table } from '@navette-js/tables';
import { kg } from '../../gym.ts';
import { Exercise } from '../../models/gym.ts';
import { stalledExercises } from '../../stats.ts';
import { uid } from '../../context.ts';

// Exercises whose estimated 1RM has not improved over the last 3 workouts.
export class StalledTable extends Block(TableWidget, 'stalled') {
    static heading = 'Stagnation';
    static icon = 'o-exclamation-triangle';
    static columnSpan: any = 'full';
    _best: Map<number, number> = new Map();

    async boot(): Promise<void> {
        await super.boot();
        this._best = new Map((await stalledExercises()).map((row) => [row.id, row.best]));
    }

    getDataAdapterForTable() {
        const ids = [...this._best.keys()];
        return new ObjectionAdapter(Exercise, { modify: (query) => { query.where('exercises.user_id', uid()).whereIn('exercises.id', ids); } });
    }

    table(table: Table<Exercise>): Table<Exercise> {
        return table
            .description('1RM estimé immobile depuis 3 séances : change de fourchette de reps, de variante, ou fais une semaine plus légère')
            .paginated(false)
            .emptyStateHeading('Tout progresse')
            .emptyStateDescription('Un exercice apparaît ici si son 1RM estimé ne bouge plus pendant 3 séances')
            .emptyStateIcon('o-check-circle')
            .columns([
                TextColumn.make<Exercise>('name').label('Exercice').weight('medium'),
                TextColumn.make<Exercise>('id').label('Bloqué à').fontFamily('mono').alignEnd().formatStateUsing(({ record }) => kg(this._best.get(record.id))),
            ]);
    }
}

/** Same block on half of the dashboard's width. */
export class StalledTableHalf extends StalledTable {
    static columnSpan: any = 1;
}
