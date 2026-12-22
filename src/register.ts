// Registration: the usual fields, plus the explicit consent the health data (weight, measurements, photos) requires.
import { Checkbox } from '@navette-js/forms';
import { Register, type User } from '@navette-js/panels';
import { notifyAdmins } from './aiAccess.ts';
import { db } from './database.ts';
import type { Schema } from '@navette-js/schemas';
import { now } from './gym.ts';
import { minAge } from './legal.ts';

export class FonteRegister extends Register {
    _registered: User | null = null;

    getHeading(): string {
        return 'Créer ton compte';
    }

    formSchema(schema: Schema): Schema {
        return schema.components([
            this.getNameFormComponent(),
            this.getEmailFormComponent(),
            this.getPasswordFormComponent(),
            this.getPasswordConfirmationFormComponent(),
            Checkbox.make('age').label(`J'ai au moins ${minAge()} ans`).required().accepted()
                .validationMessages({ accepted: `L'inscription est réservée aux personnes de ${minAge()} ans et plus.` }),
            Checkbox.make('terms').label('J\'accepte les conditions d\'utilisation et la politique de confidentialité').required().accepted()
                .validationMessages({ accepted: 'Ton accord est nécessaire pour créer un compte.' }),
            Checkbox.make('consent')
                .label('J\'accepte que mes données de santé (poids, mensurations, photos, alimentation) soient gardées pour mon suivi')
                .helperText('Tu retires ton accord à tout moment en supprimant ton compte')
                .required().accepted()
                .validationMessages({ accepted: 'Ton accord est nécessaire : l\'application sert à suivre ces données.' }),
        ]);
    }

    protected mutateFormDataBeforeRegister(data: Record<string, unknown>): Record<string, unknown> {
        const { consent: _consent, terms: _terms, age: _age, ...rest } = data;
        return rest;
    }

    /** The account, then the date of the consent (the auth provider only writes its own fields). */
    protected async handleRegistration(data: Record<string, unknown>): Promise<User> {
        const user = await super.handleRegistration(data);
        await db('users').where('id', user.id).update({ consented_at: now() });
        this._registered = user;
        return user;
    }

    /** The email to confirm the address could not be sent: the account exists all the same, so it is signed in, and the
     * administrators are told to confirm the address themselves. */
    async register(): Promise<void> {
        try {
            await super.register();
        } catch (error) {
            const user = this._registered;
            if (!user) throw error;
            console.error('E-mail de confirmation non envoyé :', error);
            await notifyAdmins('E-mail de confirmation non envoyé', `${user.name} (${user.email}) vient de s'inscrire mais n'a pas reçu son lien. Tu peux confirmer son adresse depuis Comptes.`);
            const { panel, res } = this._ctx as any;
            panel.logIn(res, user, false);
            this.redirect(panel.getUrl());
        }
    }
}
