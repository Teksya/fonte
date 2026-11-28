// A few notifications of Navette have their text written in English in its code (password reset, generic "Created"),
// where the rest of its interface is translated. They are put in French as they are sent: same id, status and icon,
// only the words change. Imported once by the panel (src/panels/app.ts).
import { Notification } from '@navette-js/panels';

const TEXTS: Record<string, string> = {
    'We have emailed your password reset link.': 'Lien envoyé, si ce compte existe',
    "If your account doesn't exist, you will not receive the email.": 'Regarde dans ta boîte de réception, et dans les spams. Le lien est valable 60 minutes.',
    'This password reset token is invalid.': 'Ce lien n\'est plus valable : demande un nouveau mot de passe',
    'Your password has been reset.': 'Ton mot de passe a été changé',
    'Too many requests': 'Trop de tentatives',
    'Created': 'Créé',
    'Submitted': 'Envoyé',
    'The file could not be read: upload a CSV or XLSX file.': 'Le fichier est illisible : envoie un fichier CSV ou XLSX.',
};

const PATTERNS: [RegExp, (...groups: string[]) => string][] = [
    [/^Please try again in (\d+) seconds?\.$/, (seconds) => `Réessaie dans ${seconds} seconde${Number(seconds) > 1 ? 's' : ''}.`],
];

/** The French text of a notification title or body, or the text itself when it is not one of Navette's English ones. */
export function frenchNotificationText(text: unknown): unknown {
    if (typeof text !== 'string') return text;
    if (TEXTS[text]) return TEXTS[text];
    for (const [pattern, replace] of PATTERNS) {
        const match = pattern.exec(text);
        if (match) return replace(...match.slice(1));
    }
    return text;
}

const send = Notification.prototype.send;
if (!(send as { french?: boolean }).french) {
    const french = function (this: Notification) {
        const data = (this as unknown as { data: Record<string, unknown> }).data;
        data.title = frenchNotificationText(data.title);
        data.body = frenchNotificationText(data.body);
        return send.call(this);
    };
    (french as { french?: boolean }).french = true;
    Notification.prototype.send = french as typeof send;
}
