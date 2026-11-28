import { Stat, StatsOverviewWidget } from '@navette-js/panels';
import { mine } from '../../database.ts';
import { getLayout } from '../../layout.ts';
import { proteinToday } from '../../protein.ts';
import { trainingMinutes, weekStreak, weekSummary } from '../../stats.ts';

const fr = (n: number) => n.toLocaleString('fr-FR');
/** "+2 vs 7 jours avant": a change always says what it compares to. */
const change = (now: number, before: number, unit = '') => {
    const diff = Math.round((now - before) * 10) / 10;
    if (!before && !now) return null;
    if (!diff) return 'Comme les 7 jours avant';
    return `${diff > 0 ? '+' : '−'}${fr(Math.abs(diff))}${unit} vs 7 jours avant`;
};
const duration = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`);

// The figures at the top of the dashboard, chosen by each account (page Personnaliser). No color and no icon: the
// numbers are the content.
export class WeekStats extends StatsOverviewWidget {
    static isLazy = false;
    // The figures were changed in the editor: render again.
    static listeners = { ...((StatsOverviewWidget as any).listeners ?? {}), 'layout-changed': 'layoutRefresh' };

    layoutRefresh(): void { /* rendering again is enough */ }

    async getStats(): Promise<Stat[]> {
        const keys = getLayout().stats;
        const needsWeek = keys.some((key) => ['seances', 'series', 'volume', 'records'].includes(key));
        const [week, before] = needsWeek ? await Promise.all([weekSummary(), weekSummary(7)]) : [null, null];
        const build: Record<string, () => Promise<Stat> | Stat> = {
            seances: () => Stat.make('Séances, 7 jours', week!.workouts).description(change(week!.workouts, before!.workouts)),
            series: () => Stat.make('Séries de travail, 7 jours', week!.sets).description(change(week!.sets, before!.sets)),
            volume: () => Stat.make('Volume, 7 jours', `${fr(week!.volume)} kg`).description(change(week!.volume, before!.volume, ' kg')),
            records: () => Stat.make('Records, 30 jours', week!.records).description('Séries au-dessus de ton meilleur 1RM estimé'),
            regularite: async () => {
                const streak = await weekStreak();
                return Stat.make('Régularité', `${streak} ${streak > 1 ? 'semaines' : 'semaine'}`)
                    .description(streak ? 'd\'affilée avec au moins une séance' : 'Une séance cette semaine lance ta série');
            },
            proteines: async () => {
                const protein = await proteinToday();
                return Stat.make('Protéines du jour', `${protein.total} / ${protein.goal} g`)
                    .description(protein.total >= protein.goal ? 'Objectif atteint' : `Encore ${protein.goal - protein.total} g`);
            },
            poids: async () => {
                const rows: { weight_kg: number; date: string }[] = await mine('body_metrics').whereNotNull('weight_kg').orderBy('date', 'desc').limit(2).select('weight_kg', 'date');
                if (!rows.length) return Stat.make('Poids du corps', '–').description('Aucune pesée enregistrée');
                const diff = rows[1] ? Math.round((rows[0].weight_kg - rows[1].weight_kg) * 10) / 10 : 0;
                return Stat.make('Poids du corps', `${fr(Number(rows[0].weight_kg))} kg`)
                    .description(rows[1] ? (diff ? `${diff > 0 ? '+' : '−'}${fr(Math.abs(diff))} kg vs pesée précédente` : 'Comme la pesée précédente') : 'Première pesée');
            },
            duree: async () => {
                const [now, previous] = await Promise.all([trainingMinutes(), trainingMinutes(7)]);
                return Stat.make('Temps d\'entraînement, 7 jours', duration(now)).description(change(now, previous, ' min'));
            },
        };
        return Promise.all(keys.filter((key) => key in build).map((key) => build[key]()));
    }
}
