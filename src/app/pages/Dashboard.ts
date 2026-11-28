import { Action } from '@navette-js/actions';
import { needsOnboarding } from '../../profile.ts';
import { TextInput, ToggleButtons } from '@navette-js/forms';
import { addProtein, proteinToday, undoProtein } from '../../protein.ts';
import { Dashboard as BaseDashboard, Notification } from '@navette-js/panels';
import { markdownToHtml, raw, sanitizeHtml } from '@navette-js/support';
import { coachEnabled } from '../../coach.ts';
import { AiLimitError } from '../../quota.ts';
import { generateWeeklyReview, latestReview } from '../../weekly.ts';
import { getLayout, isEditing, setEditing } from '../../layout.ts';
import { reviewHtml } from '../../review.ts';
import { DashboardEditor } from '../widgets/DashboardEditor.ts';
import { blockWidget } from '../blocks.ts';
import { WeekStats } from '../widgets/WeekStats.ts';

// Home page: the week at a glance, the calendar, the progression curves and the alerts.
export class Dashboard extends BaseDashboard {
    static title = 'Tableau de bord';
    // A block or the editor changed the layout: render the grid again, without reloading the page.
    static listeners = { ...((BaseDashboard as any).listeners ?? {}), 'layout-changed': 'refreshLayout' };

    refreshLayout(): void { /* rendering again is enough: getWidgets() reads the new layout */ }

    _protein: { total: number; goal: number } | null = null;

    async boot(): Promise<void> {
        await super.boot();
        const p = await proteinToday();
        this._protein = { total: p.total, goal: p.goal };
    }

    /** A brand-new account starts with the onboarding. */
    async mount(): Promise<void> {
        if (await needsOnboarding()) this.redirect('/app/bienvenue');
    }

    getWidgets() {
        // Each account chooses its figures and its blocks, their order and their width (page Personnaliser).
        const layout = getLayout();
        const blocks = layout.blocks.filter((block) => block.place === 'dashboard').map((block) => blockWidget(block.key, block.width)).filter((widget) => widget !== null);
        // In edit mode, the editor comes first and every block carries its bar of buttons.
        return [...(isEditing() ? [DashboardEditor] : []), ...(layout.stats.length ? [WeekStats] : []), ...blocks];
    }

    getHeaderActions(): Action[] {
        return [
            // The one accent of the page: what you come here to do.
            Action.make('start').label('Démarrer une séance').icon('o-play').color('primary').url('/app/seance'),
            Action.make('protein').label(() => (this._protein ? `Protéines ${this._protein.total} / ${this._protein.goal} g` : 'Protéines')).icon('o-beaker').color('gray')
                .modalHeading('Protéines du jour')
                .modalDescription(async () => {
                    const p = await proteinToday();
                    const list = p.entries.length ? ` Aujourd'hui : ${p.entries.map((entry) => `${entry.grams} g${entry.label ? ` (${entry.label})` : ''}`).join(' + ')}.` : '';
                    return `${p.total} / ${p.goal} g.${list} Repère : 1,6 à 2,2 g par kg de poids de corps. L'objectif se règle dans Réglages.`;
                })
                .schema([
                    ToggleButtons.make('quick').label('Ajout rapide').options({ 10: '10 g', 20: '20 g', 25: '25 g', 30: '30 g', 40: '40 g' }).inline()
                        .live().afterStateUpdated(({ state, set }) => { if (state) set('grams', Number(state)); }),
                    TextInput.make('grams').label('Protéines').suffix('g').integer().minValue(1).maxValue(300).required().inputMode('numeric'),
                    TextInput.make('label').label('Quoi ?').placeholder('Shaker, poulet, skyr… (facultatif)').maxLength(80),
                ])
                .modalSubmitActionLabel('Ajouter')
                .extraModalFooterActions([
                    Action.make('undoProtein').label('Annuler le dernier ajout').color('gray')
                        .action(async () => { Notification.make().title((await undoProtein()) ? 'Dernier ajout retiré' : "Rien à annuler aujourd'hui").send(); this.redirect('/app'); }),
                ])
                .action(async ({ data }) => {
                    await addProtein(Number(data.grams), data.label ? String(data.label) : null);
                    const p = await proteinToday();
                    Notification.make().success().title(`${p.total} / ${p.goal} g de protéines`).body(p.total >= p.goal ? 'Objectif du jour atteint.' : `Encore ${p.goal - p.total} g.`).send();
                    // Reload the dashboard so the protein tile shows the new total.
                    this.redirect('/app');
                }),
            Action.make('customize').label(() => (isEditing() ? 'Terminer' : 'Personnaliser')).icon(() => (isEditing() ? 'o-check' : 'o-squares-2x2')).color('gray')
                .action(() => { setEditing(!isEditing()); this.dispatch('layout-changed'); }),
            Action.make('weeklyReview').label('Bilan de la semaine').icon('o-calendar-days').color('gray')
                .visible(coachEnabled())
                .modalHeading('Bilan de la semaine')
                .modalDescription('Écrit automatiquement par le coach chaque dimanche à partir de 18 h. Il apparaît aussi dans le chat du coach.')
                .modalContent(async () => {
                    const review = await latestReview();
                    return review
                        ? raw(`<p style="opacity:.7;margin-bottom:.5rem">Semaine du ${review.week_start.split('-').reverse().join('/')}</p>${reviewHtml(review.content)}`)
                        : 'Pas encore de bilan : le premier arrive dimanche soir, ou génère-le maintenant.';
                })
                .modalSubmitActionLabel('Générer maintenant')
                .modalWidth('2xl')
                .action(async () => {
                    try {
                        await generateWeeklyReview();
                        Notification.make().success().title('Bilan de la semaine prêt').body('Rouvre « Bilan de la semaine » ou va dans le chat du coach.').send();
                    } catch (error) {
                        console.error('Bilan de la semaine :', error);
                        Notification.make().danger().title('Le coach n\'a pas pu écrire le bilan').body(error instanceof AiLimitError ? error.message : null).send();
                    }
                }),
        ];
    }
}
