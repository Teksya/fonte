// AI coach page: a chat with Claude about the training data.
import { Action } from '@navette-js/actions';
import { Page } from '@navette-js/panels';
import { Callout, Text, UnorderedList, type Schema } from '@navette-js/schemas';
import { coachEnabled, modelName, resetConversation } from '../../coach.ts';
import { isAiAllowed, isAiEnabled } from '../../settings.ts';
import { db, mine, own } from '../../database.ts';
import { ChatThread } from '../../schemas/components/ChatThread.ts';

export class Coach extends Page {
    static slug = 'coach';
    static title = 'Coach IA';
    static navigationIcon = 'o-chat-bubble-left-right';
    static navigationGroup = 'Entraînement';
    static navigationSort = 15;

    /** Hidden from the menu (and refused) without access to the AI, or when it is switched off in Réglages. */
    static canAccess(): boolean {
        return isAiAllowed() && isAiEnabled();
    }

    getSubheading(): string | null {
        return coachEnabled() ? `Réponses de ${modelName()}, le modèle d'Anthropic` : null;
    }

    _profile: { key: string; value: string }[] = [];
    _count = 0;

    async boot(): Promise<void> {
        await super.boot();
        this._profile = await mine('coach_profile').orderBy('key');
        this._count = Number((await mine('coach_messages').count({ n: '*' }).first())?.n ?? 0);
    }

    getHeaderActions(): Action[] {
        if (!coachEnabled()) return [];
        return [
            Action.make('profile').label('Ce qu\'il sait de toi').icon('o-identification').color('gray')
                .modalHeading('Ce que le coach sait de toi')
                .modalDescription('Il complète ce profil au fil de vos échanges.')
                .schema([this._profile.length
                    ? UnorderedList.make(this._profile.map((row) => Text.make(`${row.key} : ${row.value}`))).columns(1)
                    : Text.make('Rien pour l\'instant : parle-lui de ton objectif, de ton niveau et de tes disponibilités.')])
                .modalSubmitAction(false).modalCancelActionLabel('Fermer'),
            Action.make('reset').label('Nouvelle conversation').icon('o-arrow-path').color('gray')
                .visible(this._count > 0)
                .requiresConfirmation()
                .modalDescription('La conversation est effacée ; le profil et tes données restent.')
                .action(async () => { await resetConversation(); await this.boot(); }),
        ];
    }

    contentSchema(schema: Schema): Schema {
        if (!coachEnabled()) {
            return schema.components([
                Callout.make('Coach IA non configuré')
                    .description('Ajoute ta clé API Claude dans le fichier .env (COACH_API_KEY=…) puis redémarre le serveur. Une clé se crée sur platform.claude.com.')
                    .warning(),
            ]);
        }
        return schema.components([ChatThread.make().key('chat')]);
    }
}
