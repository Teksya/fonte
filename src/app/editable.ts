// Visual customization of the dashboard: in edit mode, each block shows a bar of Navette buttons above its content
// (move, width, page of its own, hide), right where the block is.
import { e, ui } from '@navette-js/support/ui';
import { BlockPlace, DashboardBlock } from '../enums.ts';
import { getLayout, isEditing, moveBlock, setBlockPlace, setBlockWidth } from '../layout.ts';

const click = (call: string) => ({ 'wire:click': call });

/** The edit bar of a block ('' outside edit mode). */
export function blockToolbar(key: string): string {
    if (!isEditing()) return '';
    const layout = getLayout();
    const block = layout.blocks.find((item) => item.key === key);
    if (!block) return '';
    const shown = layout.blocks.filter((item) => item.place === 'dashboard');
    const index = shown.findIndex((item) => item.key === key);
    const onDashboard = block.place === 'dashboard';
    const buttons = onDashboard
        ? [
            ui.iconButton({ icon: 'o-arrow-up', label: 'Monter', tooltip: 'Monter', color: 'gray', disabled: index <= 0, attributes: click("layoutMove('up')") }),
            ui.iconButton({ icon: 'o-arrow-down', label: 'Descendre', tooltip: 'Descendre', color: 'gray', disabled: index === shown.length - 1, attributes: click("layoutMove('down')") }),
            ui.button({ color: 'gray', size: 'sm', icon: block.width === 'half' ? 'o-arrows-pointing-out' : 'o-arrows-pointing-in', attributes: click(`layoutWidth('${block.width === 'half' ? 'full' : 'half'}')`) }, block.width === 'half' ? 'Pleine largeur' : 'Demi-largeur'),
            ui.button({ color: 'gray', size: 'sm', icon: 'o-arrow-top-right-on-square', tooltip: 'Le bloc quitte le tableau de bord et gagne sa page dans le menu', attributes: click("layoutPlace('page')") }, 'Page à part'),
            ui.button({ color: 'gray', size: 'sm', icon: 'o-eye-slash', attributes: click("layoutPlace('hidden')") }, 'Masquer'),
        ]
        : [
            ui.badge({ color: 'gray' }, e(BlockPlace.getLabel(block.place) ?? '')),
            ui.button({ color: 'gray', size: 'sm', icon: 'o-arrow-uturn-left', attributes: click("layoutPlace('dashboard')") }, 'Remettre sur le tableau de bord'),
        ];
    return `<div class="mu-edit"><span class="mu-edit-name">${e(DashboardBlock.getLabel(key) ?? key)}</span><div class="mu-edit-actions">${buttons.join('')}</div></div>`;
}

/**
 * Makes a widget class a dashboard block: its edit bar, and the methods the bar calls. After each change the widget
 * sends `layout-changed`: the dashboard renders its grid again, without reloading the page.
 */
export function Block<T extends abstract new (...args: any[]) => any>(Base: T, key: string): T {
    abstract class BlockWidget extends Base {
        // Rendered with the page: a block that waits to be scrolled into view could not answer `layout-changed`.
        static isLazy = false;
        static callable = ['layoutMove', 'layoutWidth', 'layoutPlace'];
        // Edit mode switched on or off, or the layout changed: this block renders again (its bar appears, disappears or updates).
        static listeners = { ...((Base as any).listeners ?? {}), 'layout-changed': 'layoutRefresh' };

        layoutRefresh(): void { /* rendering again is enough */ }


        async layoutMove(direction: unknown): Promise<void> {
            await moveBlock(key, direction === 'up' ? -1 : 1);
            this.dispatch('layout-changed');
        }

        async layoutWidth(width: unknown): Promise<void> {
            await setBlockWidth(key, String(width));
            this.dispatch('layout-changed');
        }

        async layoutPlace(place: unknown): Promise<void> {
            await setBlockPlace(key, String(place));
            this.dispatch('layout-changed');
            // The menu gains or loses the block's page.
            this.dispatch('refresh-sidebar');
        }

        wrap(content: string, classes: string[] = []): string {
            return super.wrap(blockToolbar(key) + content, classes);
        }
    }
    return BlockWidget;
}
