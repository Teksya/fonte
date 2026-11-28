// A page for each dashboard block: it appears in the menu only for the accounts that moved the block to "a page of its
// own" (Personnaliser), and shows the block at full width.
import { Page } from '@navette-js/panels';
import { DashboardBlock } from '../../enums.ts';
import { placeOf } from '../../layout.ts';
import { loadSettings } from '../../settings.ts';
import { blockWidget } from '../blocks.ts';

class BlockPage extends Page {
    static block = '';
    static navigationGroup = 'Entraînement';
    // The block left this page (edit bar): back to the dashboard.
    static listeners = { 'layout-changed': 'leave' };

    leave(): void { this.redirect('/app'); }

    static async canAccess(user: { id: number | string }): Promise<boolean> {
        const id = Number(user.id);
        await loadSettings(id);
        return placeOf(this.block, id) === 'page';
    }

    getSubheading(): string | null {
        return DashboardBlock.getDescription((this.constructor as typeof BlockPage).block) ?? null;
    }

    getHeaderWidgets() {
        const widget = blockWidget((this.constructor as typeof BlockPage).block);
        return widget ? [widget] : [];
    }

    getHeaderWidgetsColumns() {
        return 1;
    }
}

export class VueMuscles extends BlockPage {
    static block = 'muscles';
    static slug = 'muscles';
    static title = 'Muscles travaillés';
    static navigationIcon = 'o-user';
    static navigationSort = 50;
}

export class VueProgression extends BlockPage {
    static block = 'progress';
    static slug = 'progression';
    static title = 'Progression';
    static navigationIcon = 'o-arrow-trending-up';
    static navigationSort = 51;
}

export class VueCalendrier extends BlockPage {
    static block = 'calendar';
    static slug = 'calendrier';
    static title = 'Calendrier';
    static navigationIcon = 'o-calendar-days';
    static navigationSort = 52;
}

export class VueRecords extends BlockPage {
    static block = 'records';
    static slug = 'records';
    static title = 'Records';
    static navigationIcon = 'o-trophy';
    static navigationSort = 53;
}

export class VueStagnation extends BlockPage {
    static block = 'stalled';
    static slug = 'stagnation';
    static title = 'Stagnation';
    static navigationIcon = 'o-pause-circle';
    static navigationSort = 54;
}

export class VuePoids extends BlockPage {
    static block = 'weight';
    static slug = 'courbe-de-poids';
    static title = 'Courbe de poids';
    static navigationIcon = 'o-scale';
    static navigationSort = 55;
}
