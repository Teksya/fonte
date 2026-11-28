import { Widget } from '@navette-js/panels';
import { e, ui } from '@navette-js/support/ui';
import { BlockPlace, DashboardBlock, DashboardStat } from '../../enums.ts';
import { addStat, getLayout, MAX_STATS, moveStat, removeStat, resetLayout, setBlockPlace, setEditing } from '../../layout.ts';

const click = (call: string) => ({ 'wire:click': call });

// Top of the dashboard in edit mode: the figures of the top row (order, remove, add), the blocks that are elsewhere
// (page of their own, hidden) and the way out. Built with Navette's own section, button and badge components.
export class DashboardEditor extends Widget {
    static columnSpan: any = 'full';
    static isLazy = false;
    static listeners = { 'layout-changed': 'layoutRefresh' };
    layoutRefresh(): void { /* rendering again is enough */ }
    static callable = ['statMove', 'statRemove', 'statAdd', 'bringBack', 'finish', 'restore'];

    async statMove(key: unknown, direction: unknown): Promise<void> { await moveStat(String(key), direction === 'left' ? -1 : 1); this.changed(); }
    async statRemove(key: unknown): Promise<void> { await removeStat(String(key)); this.changed(); }
    async statAdd(key: unknown): Promise<void> { await addStat(String(key)); this.changed(); }
    async bringBack(key: unknown): Promise<void> { await setBlockPlace(String(key), 'dashboard'); this.changed(); }
    async restore(): Promise<void> { await resetLayout(); this.changed(); }
    finish(): void { setEditing(false); this.changed(); }

    /** The dashboard renders its grid again (no page reload); the menu follows the pages of the moved blocks. */
    private changed(): void { this.dispatch('layout-changed'); this.dispatch('refresh-sidebar'); }

    render(): string {
        const layout = getLayout();
        const chosen = layout.stats.map((key, index) => `<div class="mu-edit-chip">
            <span>${e(DashboardStat.getLabel(key) ?? key)}</span>
            ${ui.iconButton({ icon: 'm-chevron-left', label: 'Vers la gauche', color: 'gray', size: 'sm', disabled: index === 0, attributes: click(`statMove('${key}', 'left')`) })}
            ${ui.iconButton({ icon: 'm-chevron-right', label: 'Vers la droite', color: 'gray', size: 'sm', disabled: index === layout.stats.length - 1, attributes: click(`statMove('${key}', 'right')`) })}
            ${ui.iconButton({ icon: 'm-x-mark', label: 'Retirer', color: 'gray', size: 'sm', attributes: click(`statRemove('${key}')`) })}
        </div>`).join('');
        const available = layout.stats.length >= MAX_STATS ? [] : DashboardStat.values().filter((key) => !layout.stats.includes(key));
        const add = available.map((key) => ui.button({ color: 'gray', size: 'sm', icon: 'm-plus', attributes: click(`statAdd('${key}')`) }, e(DashboardStat.getLabel(key) ?? key))).join('');
        const elsewhere = layout.blocks.filter((block) => block.place !== 'dashboard').map((block) => `<div class="mu-edit-chip">
            <span>${e(DashboardBlock.getLabel(block.key) ?? block.key)}</span>
            ${ui.badge({ color: 'gray' }, e(BlockPlace.getLabel(block.place) ?? ''))}
            ${ui.button({ color: 'gray', size: 'sm', icon: 'o-arrow-uturn-left', attributes: click(`bringBack('${block.key}')`) }, 'Remettre ici')}
        </div>`).join('');
        const content = `
            <div class="mu-edit-group"><div class="mu-edit-label">Chiffres du haut</div><div class="mu-edit-row">${chosen || '<span class="mu-edit-empty">Aucun chiffre : la rangée est masquée</span>'}</div></div>
            ${add ? `<div class="mu-edit-group"><div class="mu-edit-label">Ajouter un chiffre</div><div class="mu-edit-row">${add}</div></div>` : ''}
            ${elsewhere ? `<div class="mu-edit-group"><div class="mu-edit-label">Blocs retirés du tableau de bord</div><div class="mu-edit-row">${elsewhere}</div></div>` : ''}`;
        const footer = `<div class="mu-edit-row">${ui.button({ icon: 'o-check', attributes: click('finish()') }, 'Terminer')}${ui.button({ color: 'gray', icon: 'o-arrow-uturn-left', attributes: { ...click('restore()'), 'wire:confirm': 'Remettre les chiffres et les blocs à leur place de départ ?' } }, 'Disposition d\'origine')}</div>`;
        return this.wrap(ui.section({
            heading: 'Personnalisation du tableau de bord',
            description: 'Chaque bloc a sa barre de boutons : monte-le, descends-le, change sa largeur, envoie-le sur une page à part ou masque-le',
            icon: 'o-squares-2x2',
            footer,
        }, content));
    }
}
