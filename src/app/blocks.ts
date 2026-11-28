// The widgets behind each dashboard block: full width, and half width (a subclass with another column span, since the
// width of a Navette widget is a static property).
import type { Widget } from '@navette-js/panels';
import { BodyWeightChart, BodyWeightChartHalf } from './widgets/BodyWeightChart.ts';
import { MuscleMap, MuscleMapHalf } from './widgets/MuscleMap.ts';
import { ProgressChart, ProgressChartHalf } from './widgets/ProgressChart.ts';
import { RecordsTable, RecordsTableHalf } from './widgets/RecordsTable.ts';
import { StalledTable, StalledTableHalf } from './widgets/StalledTable.ts';
import { WorkoutCalendar, WorkoutCalendarHalf } from './widgets/WorkoutCalendar.ts';

const BLOCKS: Record<string, { full: typeof Widget; half: typeof Widget }> = {
    muscles: { full: MuscleMap, half: MuscleMapHalf },
    progress: { full: ProgressChart, half: ProgressChartHalf },
    calendar: { full: WorkoutCalendar, half: WorkoutCalendarHalf },
    records: { full: RecordsTable, half: RecordsTableHalf },
    stalled: { full: StalledTable, half: StalledTableHalf },
    weight: { full: BodyWeightChart, half: BodyWeightChartHalf },
};

export const blockWidget = (key: string, width: string = 'full'): typeof Widget | null => BLOCKS[key]?.[width === 'half' ? 'half' : 'full'] ?? null;
