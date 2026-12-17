import { Action } from '@navette-js/actions';
import { ObjectionAdapter } from '@navette-js/database';
import { Notification, Resource } from '@navette-js/panels';
import { SelectFilter, TextColumn, type Table } from '@navette-js/tables';
import { db } from '../../database.ts';
import { Report } from '../../models/Report.ts';
import { closeReport, hideProfile, isAdminUser, REASONS, ReportKind, ReportStatus } from '../../reports.ts';

// Reports of public profiles and of coach answers (src/reports.ts), for the administrators only: each one is handled
// within 24 hours (terms of use), by hiding the profile or by marking it as handled.
export class ReportResource extends Resource {
    static slug = 'signalements';
    static modelLabel = 'signalement';
    static pluralModelLabel = 'signalements';
    static navigationIcon = 'o-flag';
    static navigationLabel = 'Signalements';
    static navigationGroup = 'Réglages';
    static navigationSort = 11;
    static adapter = new ObjectionAdapter(Report, {
        // Names of the accounts, read with each row (subqueries: the table stays alone in the query).
        modify: (query) => {
            query.select(
                'reports.*',
                db('users').select('name').whereRaw('users.id = reports.target_user_id').as('target_name'),
                db('users').select('email').whereRaw('users.id = reports.target_user_id').as('target_email'),
                db('users').select('name').whereRaw('users.id = reports.reporter_user_id').as('reporter_name'),
            );
        },
    });
    static policy = {
        viewAny: (user: any) => isAdminUser(user),
        view: (user: any) => isAdminUser(user),
        delete: (user: any) => isAdminUser(user),
        deleteAny: (user: any) => isAdminUser(user),
        create: () => false,
        update: () => false,
    };

    /** Reports still to handle, next to the menu item. */
    static async getNavigationBadge(): Promise<string | null> {
        const open = Number((await db('reports').where('status', 'open').count({ n: '*' }).first())?.n ?? 0);
        return open ? String(open) : null;
    }
    static navigationBadgeColor = 'danger';

    static table(table: Table<Report>): Table<Report> {
        return table
            .columns([
                TextColumn.make<Report>('created_at').label('Reçu').since().sortable()
                    .description((report) => ReportStatus[report.status] ?? report.status),
                TextColumn.make<Report>('kind').label('Quoi')
                    .formatStateUsing(({ state }: any) => ReportKind[state as keyof typeof ReportKind] ?? String(state))
                    .description((report) => (report.kind === 'profile' ? `@${report.target}` : `Message n° ${report.target}`)),
                TextColumn.make<Report>('target_name').label('Compte visé').placeholder('Compte supprimé')
                    .description((report) => report.target_email ?? null),
                TextColumn.make<Report>('reason').label('Motif')
                    .formatStateUsing(({ state }: any) => REASONS[String(state)] ?? String(state)).badge()
                    .color((report) => (report.reason === 'autre' || report.reason === 'spam' ? 'gray' : 'danger')),
                TextColumn.make<Report>('text').label('Précisions').placeholder('—').wrap().searchable(),
                TextColumn.make<Report>('snapshot').label('Contenu signalé').placeholder('—').wrap().lineClamp(4),
                TextColumn.make<Report>('reporter_name').label('Par').placeholder('Visiteur'),
                TextColumn.make<Report>('status').label('État')
                    .formatStateUsing(({ state }: any) => ReportStatus[state as keyof typeof ReportStatus] ?? String(state)).badge()
                    .color((report) => (report.status === 'open' ? 'warning' : 'success')),
            ])
            .filters([
                SelectFilter.make('status').label('État').options(ReportStatus),
                SelectFilter.make('kind').label('Quoi').options(ReportKind),
            ])
            .recordActions([
                Action.make('openProfile').label('Voir le profil').icon('o-arrow-top-right-on-square').color('gray')
                    .authorize('viewAny')
                    .visible(({ record }) => (record as Report).kind === 'profile')
                    .url(({ record }: any) => `/u/${encodeURIComponent((record as Report).target)}`).openUrlInNewTab(),
                Action.make('hideProfile').label('Masquer le profil').icon('o-eye-slash').color('danger')
                    .authorize('viewAny')
                    .visible(({ record }) => (record as Report).kind === 'profile')
                    .requiresConfirmation()
                    .modalHeading('Masquer ce profil public ?')
                    .modalDescription('Sa page cesse d\'être visible et le compte en est prévenu. Le signalement est marqué comme traité.')
                    .modalSubmitActionLabel('Masquer')
                    .action(async ({ record }) => {
                        const report = record as Report;
                        const hidden = await hideProfile(Number(report.target_user_id));
                        await closeReport(Number(report.id));
                        Notification.make().success().title(hidden ? 'Profil masqué' : 'Le profil était déjà privé').send();
                    }),
                Action.make('done').label('Traité').icon('o-check').color('success')
                    .authorize('viewAny')
                    .visible(({ record }) => (record as Report).status === 'open')
                    .action(async ({ record }) => {
                        await closeReport(Number((record as Report).id));
                        Notification.make().success().title('Signalement traité').send();
                    }),
            ])
            // To handle first, then the newest.
            .defaultSort((query: any) => query.orderByRaw('reports.status = \'done\'').orderBy('reports.created_at', 'desc').orderBy('reports.id', 'desc'));
    }
}
