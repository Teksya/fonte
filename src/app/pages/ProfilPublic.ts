// Public profile settings: switch it on, pick a pseudo, a photo, and what the page shows (src/publicProfile.ts).
import { randomUUID } from 'node:crypto';
import { Action } from '@navette-js/actions';
import { CheckboxList, FileUpload, fillSchema, getSchemaState, Textarea, TextInput, Toggle, validateSchema } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, EmbeddedSchema, Form, Section, Text, type Schema } from '@navette-js/schemas';
import { uid } from '../../context.ts';
import { db } from '../../database.ts';
import { avatars, getPublicProfile, savePublicProfile, SECTIONS, slugify, slugProblem, userOfSlug, type PublicProfile, type Section as Part } from '../../publicProfile.ts';

const appUrl = () => (process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, '');

export class ProfilPublic extends Page {
    static slug = 'profil-public';
    static title = 'Profil public';
    static navigationIcon = 'o-user-circle';
    static navigationGroup = 'Réglages';
    static navigationSort = 2;

    data: Record<string, unknown> = {};
    _profile: PublicProfile | null = null;

    async boot(): Promise<void> {
        await super.boot();
        this._profile = await getPublicProfile(uid());
    }

    async mount(): Promise<void> {
        fillSchema(this.getSchema('form'), this.data);
        const profile = this._profile!;
        let slug = profile.slug;
        if (!slug) {
            // A first pseudo from the name, made unique with a number when taken.
            const user = await db('users').where('id', uid()).first('name');
            const base = slugify(String(user?.name ?? '')).slice(0, 24) || 'athlete';
            slug = base.length >= 3 ? base : `${base}-fonte`;
            for (let n = 2; (await userOfSlug(slug)) !== null && (await userOfSlug(slug)) !== uid(); n++) slug = `${base}-${n}`;
        }
        Object.assign(this.data, {
            enabled: profile.enabled,
            slug,
            name: profile.name,
            bio: profile.bio,
            avatar: profile.avatar ? { [randomUUID()]: profile.avatar } : {},
            sections: profile.sections,
        });
    }

    async save(): Promise<void> {
        const form = this.getSchema('form');
        const errors = await validateSchema(form);
        if (Object.keys(errors).length) {
            Notification.make().danger().title('Profil non enregistré').body(Object.values(errors).flat()[0] ?? 'Vérifie les champs signalés.').send();
            return;
        }
        const state = await getSchemaState(form);
        try {
            await savePublicProfile(uid(), {
                enabled: Boolean(state.enabled),
                slug: String(state.slug ?? ''),
                name: String(state.name ?? ''),
                bio: String(state.bio ?? ''),
                avatar: typeof state.avatar === 'string' ? state.avatar : null,
                sections: (Array.isArray(state.sections) ? state.sections : []) as Part[],
            });
        } catch (error) {
            Notification.make().danger().title('Profil non enregistré').body((error as Error).message).send();
            return;
        }
        this._profile = await getPublicProfile(uid());
        this.data.avatar = this._profile.avatar ? { [randomUUID()]: this._profile.avatar } : {};
        Notification.make().success().title(this._profile.enabled ? 'Profil public enregistré' : 'Profil enregistré, il reste privé')
            .body(this._profile.enabled ? 'Ton lien est prêt à partager.' : 'Active « Rendre mon profil public » pour que le lien marche.').send();
    }

    formSchema(schema: Schema): Schema {
        return schema.components([
            Section.make('Ta page')
                .aside()
                .icon('o-user-circle')
                .description('Une page que tes potes ouvrent sans compte, pour voir ce que tu soulèves. Elle reste privée tant que tu ne l\'actives pas.')
                .schema([
                    Toggle.make('enabled').label('Rendre mon profil public'),
                    TextInput.make('slug').label('Pseudo').prefix(`${appUrl().replace(/^https?:\/\//, '')}/u/`).required().maxLength(30)
                        .helperText('Lettres minuscules, chiffres et tirets.'),
                    TextInput.make('name').label('Nom affiché').maxLength(40).placeholder('Ton prénom ou un surnom'),
                    Textarea.make('bio').label('Bio').rows(2).maxLength(160).placeholder('Ex. : 3 séances par semaine, objectif 100 kg au développé couché'),
                    FileUpload.make('avatar').label('Photo de profil').avatar().storage(avatars).directory(() => `u${uid()}`).maxSize(4096)
                        .preventFilePathTampering(true, (file: string) => file === this._profile?.avatar)
                        .helperText('Visible par tous ceux qui ont le lien, seulement quand le profil est public.'),
                ]),
            Section.make('Ce que tu montres')
                .aside()
                .icon('o-eye')
                .description('Rien d\'autre n\'est jamais affiché : ni ton e-mail, ni ton poids, ni tes mensurations, ni tes photos de progression, ni ce que tu manges.')
                .schema([
                    CheckboxList.make('sections').hiddenLabel().options(SECTIONS).columns(1),
                ]),
        ]);
    }

    contentSchema(schema: Schema): Schema {
        const profile = this._profile!;
        const url = profile.slug ? `${appUrl()}/u/${profile.slug}` : '';
        return schema.components([
            Section.make(profile.enabled ? 'Ton profil est public' : 'Ton profil est privé')
                .icon(profile.enabled ? 'o-globe-alt' : 'o-lock-closed')
                .description(profile.enabled ? 'Copie le lien et envoie-le à qui tu veux.' : 'Le lien ne montre rien tant que tu n\'actives pas « Rendre mon profil public », puis Enregistrer.')
                .aside()
                .schema([
                    ...(url ? [Text.make(url).copyable().fontFamily('mono').size('sm')] : []),
                    ...(url && profile.enabled ? [Actions.make([Action.make('open').label('Voir ma page').icon('o-arrow-top-right-on-square').color('gray').url(`/u/${profile.slug}`).openUrlInNewTab()]).key('openActions')] : []),
                ]),
            Form.make([EmbeddedSchema.make('form')]).id('form'),
            Actions.make([Action.make('save').label('Enregistrer').icon('o-check').action(() => this.save())]).key('saveActions').alignment('end'),
        ]);
    }
}
