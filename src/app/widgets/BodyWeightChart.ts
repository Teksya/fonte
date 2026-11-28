import { Block } from '../editable.ts';
import { ChartWidget } from '@navette-js/panels';
import { mine } from '../../database.ts';
import { shortDate } from '../../gym.ts';

// Body weight over time, above the measurements list.
export class BodyWeightChart extends Block(ChartWidget, 'weight') {
    static heading = 'Poids du corps';
    static pollingInterval = null;
    static columnSpan: any = 'full';
    static maxHeight = '260px';

    getType() {
        return 'line';
    }

    async getData() {
        const rows: { date: string; weight_kg: number }[] = await mine('body_metrics').whereNotNull('weight_kg').orderBy('date').select('date', 'weight_kg');
        // 7-measurement moving average: smooths the daily ups and downs.
        const average = rows.map((_, i) => { const part = rows.slice(Math.max(0, i - 6), i + 1); return Math.round((part.reduce((sum, row) => sum + Number(row.weight_kg), 0) / part.length) * 10) / 10; });
        return {
            datasets: [
                { label: 'Poids (kg)', data: rows.map((row) => Number(row.weight_kg)), tension: 0.3 },
                ...(rows.length >= 4 ? [{ label: 'Tendance', data: average, borderDash: [4, 4], borderColor: '#9ca3af', backgroundColor: '#9ca3af', pointRadius: 0, tension: 0.4 }] : []),
            ],
            labels: rows.map((row) => shortDate(`${String(row.date).slice(0, 10)} 12:00:00`)),
        };
    }
}

/** Same block on half of the dashboard's width. */
export class BodyWeightChartHalf extends BodyWeightChart {
    static columnSpan: any = 1;
}
