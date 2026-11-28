// Registration: the usual fields, plus the explicit consent the health data (weight, measurements, photos) requires.
import { Checkbox } from '@navette-js/forms';
import { Register, type User } from '@navette-js/panels';
import { db } from './database.ts';
import type { Schema } from '@navette-js/schemas';
import { now } from './gym.ts';
import { minAge } from './legal.ts';

export class FonteRegister extends Register {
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
        return user;
    }
}
