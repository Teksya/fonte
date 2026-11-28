import { Block } from '../editable.ts';
import { JsWidget } from '@navette-js/panels';
import { ChartPeriod, Muscle } from '../../enums.ts';
import { setsPerMuscle } from '../../stats.ts';

const VERSION = Date.now().toString(36);
/** Muscles seen from behind: the body turns its back when one of them is picked in the list. */
const BACK = ['dos', 'triceps', 'ischios', 'fessiers', 'mollets', 'lombaires'];
/** Muscles drawn on the body (cardio and "autre" have no place on it). */
const ON_BODY = Muscle.values().filter((key) => key !== 'cardio' && key !== 'autre');

// 3D body of the dashboard: each muscle colored by its working sets per week. Rendered in the browser with three.js
// (public/js/muscle-map.js): Navette has no 3D component.
export class MuscleMap extends Block(JsWidget, 'muscles') {
    static columnSpan: any = 'full';
    static pollingInterval = null;
    static callable = ['setPeriod'];
    static locked = ['period'];
    period = 'd7';

    setPeriod(period: unknown): void {
        if (ChartPeriod.has(String(period))) this.period = String(period);
    }

    getRenderer(): string {
        return `/js/muscle-map.js?v=${VERSION}`;
    }

    async getRendererConfiguration(): Promise<Record<string, unknown>> {
        const days = Number(this.period.slice(1));
        const count = new Map((await setsPerMuscle(days)).map((row: any) => [row.muscle, Number(row.n)]));
        return {
            heading: 'Muscles travaillés',
            description: 'Séries de travail par semaine, repère 10 à 20 par muscle',
            period: this.period,
            periods: ChartPeriod.values().map((key) => ({ key, label: ChartPeriod.getLabel(key) })),
            muscles: ON_BODY.map((key) => ({
                key,
                label: Muscle.getLabel(key) ?? key,
                perWeek: Math.round(((count.get(key) ?? 0) * 7 / days) * 10) / 10,
                back: BACK.includes(key),
            })),
        };
    }
}

/** Same block on half of the dashboard's width. */
export class MuscleMapHalf extends MuscleMap {
    static columnSpan: any = 1;
}
