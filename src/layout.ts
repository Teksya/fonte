// Dashboard layout of each account: which figures are shown at the top, and for each block (3D body, 1RM curve,
// calendar, records…) whether it is on the dashboard, on a page of its own or hidden, in which order and how wide.
import { BlockPlace, BlockWidth, DashboardBlock, DashboardStat } from './enums.ts';
import { currentUserId } from './context.ts';
import { getDashboardRaw, setDashboardRaw } from './settings.ts';

export type BlockLayout = { key: string; place: string; width: string };
export type DashboardLayout = { stats: string[]; blocks: BlockLayout[] };

export const MAX_STATS = 8;

export const defaultLayout = (): DashboardLayout => ({
    stats: ['seances', 'series', 'volume', 'regularite'],
    blocks: [
        { key: 'muscles', place: 'dashboard', width: 'full' },
        { key: 'progress', place: 'dashboard', width: 'full' },
        { key: 'calendar', place: 'dashboard', width: 'full' },
        { key: 'records', place: 'dashboard', width: 'half' },
        { key: 'stalled', place: 'dashboard', width: 'half' },
        { key: 'weight', place: 'hidden', width: 'half' },
    ],
});

/** A valid layout from anything (a saved JSON, a form state): unknown keys are dropped, missing blocks are added. */
export function normalizeLayout(input: unknown): DashboardLayout {
    const base = defaultLayout();
    const raw = (input && typeof input === 'object' ? input : {}) as { stats?: unknown; blocks?: unknown };
    const stats = Array.isArray(raw.stats)
        ? [...new Set(raw.stats.map(String).filter((key) => DashboardStat.has(key)))].slice(0, MAX_STATS)
        : base.stats;
    const blocks: BlockLayout[] = [];
    for (const item of Array.isArray(raw.blocks) ? raw.blocks : []) {
        const block = (item ?? {}) as Partial<BlockLayout>;
        const key = String(block.key ?? '');
        if (!DashboardBlock.has(key) || blocks.some((other) => other.key === key)) continue;
        blocks.push({
            key,
            place: BlockPlace.has(String(block.place)) ? String(block.place) : 'dashboard',
            width: BlockWidth.has(String(block.width)) ? String(block.width) : 'full',
        });
    }
    for (const block of base.blocks) if (!blocks.some((other) => other.key === block.key)) blocks.push(block);
    return { stats, blocks };
}

/** The layout of the current user (or of `userId`, whose settings must be loaded). */
export function getLayout(userId?: number): DashboardLayout {
    const raw = getDashboardRaw(userId);
    if (!raw) return defaultLayout();
    try { return normalizeLayout(JSON.parse(raw)); } catch { return defaultLayout(); }
}

export async function saveLayout(input: unknown): Promise<DashboardLayout> {
    const layout = normalizeLayout(input);
    await setDashboardRaw(JSON.stringify(layout));
    return layout;
}

export const resetLayout = () => setDashboardRaw('');

/** Where a block is shown for a user: `dashboard`, `page` or `hidden`. */
export const placeOf = (key: string, userId?: number) => getLayout(userId).blocks.find((block) => block.key === key)?.place ?? 'hidden';

// --- Edit mode (visual customization on the dashboard itself): kept in memory, per account.
const editing = new Set<number>();
export const isEditing = (): boolean => { const id = currentUserId(); return id !== null && editing.has(id); };
export function setEditing(on: boolean): void {
    const id = currentUserId();
    if (id === null) return;
    if (on) editing.add(id); else editing.delete(id);
}

const swap = <T>(list: T[], a: number, b: number) => { [list[a], list[b]] = [list[b], list[a]]; };

/** Moves a block one step up (-1) or down (1) among the blocks shown on the dashboard. */
export async function moveBlock(key: string, step: -1 | 1): Promise<void> {
    const layout = getLayout();
    const shown = layout.blocks.map((block, index) => ({ block, index })).filter(({ block }) => block.place === 'dashboard');
    const at = shown.findIndex(({ block }) => block.key === key);
    const target = shown[at + step];
    if (at < 0 || !target) return;
    swap(layout.blocks, shown[at].index, target.index);
    await saveLayout(layout);
}

export async function setBlockWidth(key: string, width: string): Promise<void> {
    const layout = getLayout();
    const block = layout.blocks.find((item) => item.key === key);
    if (!block || !BlockWidth.has(width)) return;
    block.width = width;
    await saveLayout(layout);
}

/** Puts a block on the dashboard (at the end), on a page of its own, or hides it. */
export async function setBlockPlace(key: string, place: string): Promise<void> {
    const layout = getLayout();
    const at = layout.blocks.findIndex((item) => item.key === key);
    if (at < 0 || !BlockPlace.has(place)) return;
    const [block] = layout.blocks.splice(at, 1);
    block.place = place;
    layout.blocks.push(block);
    await saveLayout(layout);
}

export async function moveStat(key: string, step: -1 | 1): Promise<void> {
    const layout = getLayout();
    const at = layout.stats.indexOf(key);
    if (at < 0 || at + step < 0 || at + step >= layout.stats.length) return;
    swap(layout.stats, at, at + step);
    await saveLayout(layout);
}

export async function removeStat(key: string): Promise<void> {
    const layout = getLayout();
    await saveLayout({ ...layout, stats: layout.stats.filter((item) => item !== key) });
}

export async function addStat(key: string): Promise<void> {
    const layout = getLayout();
    if (layout.stats.includes(key) || layout.stats.length >= MAX_STATS) return;
    await saveLayout({ ...layout, stats: [...layout.stats, key] });
}
