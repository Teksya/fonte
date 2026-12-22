import { Action, ActionGroup } from '@navette-js/actions';
import { Select, TextInput, Toggle } from '@navette-js/forms';
import { DeleteAction, EditAction, Notification, Resource } from '@navette-js/panels';
import { Section, type Schema } from '@navette-js/schemas';
import { SelectFilter, TernaryFilter, TextColumn, ToggleColumn, type Table } from '@navette-js/tables';
import { AccountAdapter, demotionBlocker, disconnectPhones, hasTwoFactor, MIN_PASSWORD, removeTwoFactor, setEmailVerified, setPassword, setSuspended, suggestPassword, suspensionBlocker } from '../../adminAccounts.ts';
import { setAiAccess } from '../../aiAccess.ts';
import { db } from '../../database.ts';
import { Role } from '../../enums.ts';
import { deletionBlocker } from '../../erase.ts';
import { User } from '../../models/User.ts';

const isAdmin = async (user: any) => Boolean(user?.id) && (await db('users').where('id', user.id).first('role'))?.role === 'admin';

const done = (title: string, body?: string) => {
    const notification = Notification.make().success().title(title);
    (body ? notification.body(body) : notification).send();
};

/** The password shown in clear, already filled with a suggestion: the administrator hands it over themselves. */
const passwordField = () => TextInput.make('password').label('Mot de passe').required().minLength(MIN_PASSWORD).maxLength(255)
    .default(() => suggestPassword()).autocomplete('off').copyable();

/** What can be done to an account without any email, in the menu of its row and at the top of its page. */
const accountActions = () => [
    Action.make('verifyEmail').label('Confirmer l\'e-mail').icon('o-check-badge').color('success').authorize('update')
        .visible(({ record }) => !(record as User).email_verified_at)
        .action(async ({ record }) => {
            await setEmailVerified(Number((record as User).id), true);
            done('Adresse confirmée', `${(record as User).name} peut utiliser Fonte.`);
        }),
    Action.make('changePassword').label('Changer le mot de passe').icon('o-key').color('gray').authorize('update')
        .modalHeading(({ record }) => `Nouveau mot de passe pour ${(record as User).name}`)
        .modalDescription('Aucun e-mail n\'est envoyé : copie-le et donne-le toi-même. L\'ancien cesse de marcher tout de suite.')
        .schema([
            passwordField(),
            Toggle.make('disconnect').label('Déconnecter ses iPhone').default(true)
                .helperText('Un navigateur déjà connecté le reste jusqu\'à la fin de sa session. Pour le couper aussi, suspends le compte.'),
        ])
        .modalSubmitActionLabel('Changer le mot de passe')
        .action(async ({ record, data }: any) => {
            await setPassword(Number(record.id), String(data.password));
            if (data.disconnect) await disconnectPhones(Number(record.id));
            done('Mot de passe changé');
        }),
    Action.make('removeTwoFactor').label('Retirer la double authentification').icon('o-device-phone-mobile').color('gray').authorize('update')
        .visible(({ record }) => hasTwoFactor(Number((record as User).id)))
        .requiresConfirmation()
        .modalDescription('Pour quelqu\'un qui a perdu son téléphone ou sa clé, ou qui ne reçoit plus ses codes. Son mot de passe suffira pour se connecter, et il pourra la remettre depuis son profil.')
        .modalSubmitActionLabel('Retirer')
        .action(async ({ record }) => { await removeTwoFactor(Number((record as User).id)); done('Double authentification retirée'); }),
    Action.make('unverifyEmail').label('Redemander la confirmation').icon('o-envelope').color('gray').authorize('update')
        .visible(({ record }) => Boolean((record as User).email_verified_at) && (record as User).role !== 'admin')
        .requiresConfirmation()
        .modalDescription('Le compte est bloqué jusqu\'à ce que son adresse soit confirmée, par le lien reçu par e-mail ou par toi.')
        .action(async ({ record }) => { await setEmailVerified(Number((record as User).id), false); done('Confirmation redemandée'); }),
    Action.make('suspend').label('Suspendre').icon('o-no-symbol').color('danger').authorize('update')
        .visible(({ record }) => !(record as User).suspended_at)
        .requiresConfirmation()
        .modalHeading(({ record }) => `Suspendre ${(record as User).name} ?`)
        .modalDescription('Le compte est déconnecté partout et ne peut plus se connecter. Son profil public et son agenda sont coupés. Ses données sont gardées, et tu peux le réactiver.')
        .modalSubmitActionLabel('Suspendre')
        .action(async ({ record }) => {
            const blocker = await suspensionBlocker(Number((record as User).id));
            if (blocker) { Notification.make().danger().title('Compte non suspendu').body(blocker).send(); return; }
            await setSuspended(Number((record as User).id), true);
            done('Compte suspendu');
        }),
    Action.make('reactivate').label('Réactiver').icon('o-arrow-uturn-left').color('success').authorize('update')
        .visible(({ record }) => Boolean((record as User).suspended_at))
        .action(async ({ record }) => { await setSuspended(Number((record as User).id), false); done('Compte réactivé'); }),
];

/** Whether the account can be used, and if not why. */
const status = (user: User) => (user.suspended_at ? 'Suspendu' : user.email_verified_at ? 'Actif' : 'E-mail à confirmer');

// Accounts are created on the sign-up page, here, or with `npx navette make:user`.
export class UserResource extends Resource {
    static slug = 'users';
    static modelLabel = 'compte';
    static pluralModelLabel = 'comptes';
    static navigationIcon = 'o-users';
    static navigationLabel = 'Comptes';
    static navigationGroup = 'Réglages';
    static navigationSort = 10;
    static recordTitleAttribute = 'name';
    static globallySearchableAttributes = ['name', 'email'];
    static adapter = new AccountAdapter();
    // Accounts are managed by the administrators only; everyone else does not see this page. The signed-in user object
    // does not carry the role: it is read from the database.
    static policy = {
        viewAny: (user: any) => isAdmin(user),
        view: (user: any) => isAdmin(user),
        create: (user: any) => isAdmin(user),
        update: (user: any) => isAdmin(user),
        delete: async (user: any, account?: User) => (await isAdmin(user)) && (!account?.id || (await deletionBlocker(Number(account.id))) === null),
        deleteAny: () => false,
    };

    /** Accounts blocked until their address is confirmed, next to the menu item. */
    static async getNavigationBadge(): Promise<string | null> {
        const waiting = Number((await db('users').whereNull('email_verified_at').whereNull('suspended_at').count({ n: '*' }).first())?.n ?? 0);
        return waiting ? String(waiting) : null;
    }
    static navigationBadgeColor = 'warning';
    static navigationBadgeTooltip = 'E-mails à confirmer';

    static editHeaderActions = () => accountActions();

    static form(schema: Schema): Schema {
        return schema.components([
            Section.make('Compte')
                .schema([
                    TextInput.make('name').label('Nom').required().maxLength(255),
                    TextInput.make('email').label('E-mail').email().required().maxLength(255).unique({ ignoreRecord: true }),
                    Select.make('role').label('Rôle').options(Role).default('user').required()
                        .rule({
                            name: 'last_admin',
                            passes: async (value, { record }: any) => value === 'admin' || !record?.id || (await demotionBlocker(Number(record.id))) === null,
                            message: () => 'C\'est le seul administrateur : donne d\'abord ce rôle à un autre compte.',
                        }),
                    passwordField().visibleOn('create').helperText('Aucun e-mail n\'est envoyé : copie-le et donne-le toi-même.'),
                ])
                .columns(2)
                .columnSpanFull(),
            Section.make('Accès')
                .visibleOn('create')
                .schema([
                    Toggle.make('verified').label('E-mail déjà confirmé').default(true).helperText('Le compte marche tout de suite, sans lien à ouvrir.'),
                    Toggle.make('ai_allowed').label('Coach IA').helperText('Les appels passent par ta clé API.'),
                ])
                .columns(2)
                .columnSpanFull(),
        ]);
    }

    static table(table: Table<User>): Table<User> {
        return table
            // On a phone, only the account and its state are left: the menu of the row stays reachable without scrolling sideways.
            .columns([
                TextColumn.make<User>('name').label('Compte').searchable(['name', 'email']).sortable().weight('medium')
                    .description((user) => user.email),
                TextColumn.make<User>('status').label('État').state((user) => status(user)).badge()
                    .color((user) => (user.suspended_at ? 'danger' : user.email_verified_at ? 'success' : 'warning')),
                TextColumn.make<User>('role').label('Rôle').formatStateUsing(({ state }: any) => Role.getLabel(String(state)) ?? String(state)).badge().color((user) => (user.role === 'admin' ? 'primary' : 'gray')).visibleFrom('md'),
                ToggleColumn.make<User>('ai_allowed').label('Coach IA').visibleFrom('md').tooltip('Accès au coach IA (les appels passent par ta clé API)')
                    .updateStateUsing(async ({ state, record }) => { await setAiAccess(Number(record.id), Boolean(state)); }),
                TextColumn.make<User>('ai_requested_at').label('Demande IA').since().placeholder('—').sortable().visibleFrom('lg'),
                TextColumn.make<User>('created_at').label('Inscrit le').dateTime('d/m/Y').sortable().visibleFrom('md'),
            ])
            .filters([
                SelectFilter.make('role').label('Rôle').options(Role),
                TernaryFilter.make('email_verified_at').label('E-mail').nullable().trueLabel('Confirmé').falseLabel('À confirmer'),
                TernaryFilter.make('suspended_at').label('Suspension').nullable().trueLabel('Suspendus').falseLabel('Non suspendus'),
                TernaryFilter.make('ai_allowed').label('Coach IA'),
                TernaryFilter.make('ai_requested_at').label('Demande IA en attente').nullable(),
            ])
            .recordActions([
                ActionGroup.make([EditAction.make(), ...accountActions(), DeleteAction.make()
                    .modalDescription('Tout est effacé pour de bon : séances, programmes, mesures, photos, échanges avec le coach. Pour seulement couper l\'accès, suspends le compte.')]),
            ])
            .groupedBulkActions([
                Action.make('verifySelected').label('Confirmer les e-mails').icon('o-check-badge').authorize('viewAny')
                    .action(async ({ livewire }: any) => {
                        const ids = (await livewire.getSelectedRecordKeys()).map(Number);
                        const waiting: number[] = await db('users').whereIn('id', ids).whereNull('email_verified_at').pluck('id');
                        for (const id of waiting) await setEmailVerified(id, true);
                        livewire.deselectAllTableRecords();
                        done(waiting.length ? `${waiting.length} adresse${waiting.length > 1 ? 's' : ''} confirmée${waiting.length > 1 ? 's' : ''}` : 'Déjà confirmées');
                    }),
            ])
            // Pending requests first.
            .defaultSort((query: any) => query.orderByRaw('ai_requested_at is null').orderBy('ai_requested_at', 'desc').orderBy('created_at', 'desc'));
    }
}
