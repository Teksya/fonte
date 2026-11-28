import { Block } from '../editable.ts';
import { CalendarWidget, type CalendarEvent } from '@navette-js/panels';
import { db, mine, own } from '../../database.ts';
import { TIMEZONE } from '../../gym.ts';

/** Local YYYY-MM-DD of a UTC database timestamp. */
const localDay = (value: string) => new Date(String(value).replace(' ', 'T') + 'Z').toLocaleDateString('sv-SE', { timeZone: TIMEZONE });

// The workouts of the month: regularity at a glance.
export class WorkoutCalendar extends Block(CalendarWidget, 'calendar') {
    static heading = 'Tes séances';
    static columnSpan: any = 'full';

    getViews() {
        return ['month', 'list'] as ('month' | 'list')[];
    }

    getFirstDayOfWeek(): number {
        return 1;
    }

    getLocale(): string {
        return 'fr-FR';
    }

    async getEvents({ start, end }: { start: string; end: string }): Promise<CalendarEvent[]> {
        // One day of margin on each side for the time zone, then filtered on the local day.
        const rows: any[] = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at')
            .where('started_at', '>=', `${start} 00:00:00`).where('started_at', '<', `${end} 23:59:59`)
            .select('id', 'name', 'started_at', 'routine_id',
                mine('workout_sets').count('*').whereRaw('workout_sets.workout_id = workouts.id').where('is_warmup', false).as('sets'));
        return rows
            .map((row) => ({ row, day: localDay(row.started_at) }))
            .filter(({ day }) => day >= start && day <= end)
            .map(({ row, day }) => ({
                id: row.id,
                title: `${row.name ?? 'Séance'} · ${row.sets} séries`,
                start: day,
                color: row.routine_id ? 'primary' : 'gray',
                url: `/app/historique/${row.id}/edit`,
            }));
    }
}

/** Same block on half of the dashboard's width. */
export class WorkoutCalendarHalf extends WorkoutCalendar {
    static columnSpan: any = 1;
}
