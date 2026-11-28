import { Block } from '../editable.ts';
import { Select } from '@navette-js/forms';
import { ChartWidget } from '@navette-js/panels';
import type { Schema } from '@navette-js/schemas';
import { db, mine, own } from '../../database.ts';
import { e1rmHistory } from '../../stats.ts';
import { shortDate } from '../../gym.ts';

export class ProgressChart extends Block(ChartWidget, 'progress') {
    static heading = '1RM estimé par séance';
    // Data only changes after a workout: no polling.
    static pollingInterval = null;
    static description = 'La courbe à faire monter : ton meilleur 1RM estimé de chaque séance';
    static columnSpan: any = 'full';
    // The main chart of the page, but never taller than a screen.
    static maxHeight = '320px';
    // Not a public property (leading underscore): it stays on the server.
    _exercises: Record<string, string> = {};

    async boot(): Promise<void> {
        await super.boot();
        const rows = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
            .where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm')
            .groupBy('exercises.id', 'exercises.name').orderByRaw('count(*) desc')
            .select('exercises.id', 'exercises.name');
        this._exercises = Object.fromEntries(rows.map((row: { id: number; name: string }) => [String(row.id), row.name]));
    }

    getType() {
        return 'line';
    }

    /** Exercise picked with Navette's own select (searchable list), in the filter dropdown of the widget's header. */
    filtersFormSchema(schema: Schema): Schema {
        return schema.components([
            Select.make('exercise').label('Exercice').options(this._exercises).searchable().selectablePlaceholder(false)
                .default(Object.keys(this._exercises)[0] ?? null),
        ]);
    }

    async getData() {
        const filters = this._exercises;
        // The value comes from the browser: only an exercise of the list is used.
        const picked = String(this.filters?.exercise ?? '');
        const id = picked in filters ? picked : Object.keys(filters)[0];
        if (!id) return { datasets: [], labels: [] };
        const history = await e1rmHistory(Number(id));
        return {
            datasets: [
                { label: `1RM estimé (kg) · ${filters[id]}`, data: history.map((row: any) => Number(row.e1rm)), tension: 0.3 },
                { label: 'Charge max (kg)', data: history.map((row: any) => Number(row.weight)), borderDash: [4, 4], borderColor: '#9ca3af', backgroundColor: '#9ca3af' },
            ],
            labels: history.map((row: any) => shortDate(row.started_at)),
        };
    }
}

/** Same block on half of the dashboard's width. */
export class ProgressChartHalf extends ProgressChart {
    static columnSpan: any = 1;
}
