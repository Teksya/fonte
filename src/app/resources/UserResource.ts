import { ObjectionAdapter } from '@navette-js/database';
import { Select, TextInput } from '@navette-js/forms';
import { Resource } from '@navette-js/panels';
import type { Schema } from '@navette-js/schemas';
import { TextColumn, SelectFilter, TernaryFilter, ToggleColumn, type Table } from '@navette-js/tables';
import { User } from '../../models/User.ts';

import { Role } from '../../enums.ts';
import { db } from '../../database.ts';
import { setAiAccess } from '../../aiAccess.ts';

// Users sign up or are created with `npx navette make:user`; here you edit their name and role.
const isAdmin = async (user: any) => Boolean(user?.id) && (await db('users').where('id', user.id).first('role'))?.role === 'admin';

export class UserResource extends Resource {
    static slug = 'users';
    static modelLabel = 'compte';
    static pluralModelLabel = 'comptes';
    static navigationIcon = 'o-users';
    static navigationLabel = 'Compte';
    static navigationGroup = 'Réglages';
    static navigationSort = 10;
    static recordTitleAttribute = 'name';
    static globallySearchableAttributes = ['name', 'email'];
    static adapter = new ObjectionAdapter(User);
    // Accounts are managed by the administrators only; everyone else does not see this page. The signed-in user object
    // does not carry the role: it is read from the database.
    static policy = {
        viewAny: (user: any) => isAdmin(user),
        view: (user: any) => isAdmin(user),
        update: (user: any) => isAdmin(user),
        delete: (user: any) => isAdmin(user),
        deleteAny: (user: any) => isAdmin(user),
        create: () => false,
    };

    static form(schema: Schema): Schema {
        return schema.components([
            TextInput.make('name').label('Nom').required().maxLength(255),
            TextInput.make('email').label('E-mail').email().required().maxLength(255).unique({ ignoreRecord: true }),
            Select.make('role').label('Rôle').options(Role).required(),
        ]);
    }

    static table(table: Table<User>): Table<User> {
        return table
            .columns([
                TextColumn.make<User>('name').label('Nom').searchable().sortable(),
                TextColumn.make<User>('email').label('E-mail').searchable(),
                TextColumn.make<User>('role').label('Rôle').formatStateUsing(({ state }: any) => Role.getLabel(String(state)) ?? String(state)).badge().color((user) => (user.role === 'admin' ? 'warning' : 'gray')),
                ToggleColumn.make<User>('ai_allowed').label('Coach IA').tooltip('Accès au coach IA (les appels passent par ta clé API)')
                    .updateStateUsing(async ({ state, record }) => { await setAiAccess(Number(record.id), Boolean(state)); }),
                TextColumn.make<User>('ai_requested_at').label('Demande IA').since().placeholder('—').sortable(),
                TextColumn.make<User>('created_at').label('Inscrit le').dateTime().sortable(),
            ])
            .filters([
                SelectFilter.make('role').label('Rôle').options(Role),
                TernaryFilter.make('ai_allowed').label('Coach IA'),
                TernaryFilter.make('ai_requested_at').label('Demande IA en attente').nullable(),
            ])
            // Pending requests first.
            .defaultSort((query: any) => query.orderByRaw('ai_requested_at is null').orderBy('ai_requested_at', 'desc').orderBy('created_at', 'desc'));
    }
}
