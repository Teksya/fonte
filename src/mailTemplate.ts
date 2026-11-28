// What the emails look like: Navette gives a message (subject, lines, an optional button, closing lines); here it is put
// in French, in the app's voice, and laid out as HTML (logo, button, footer) with a plain text version for every client.
import type { MailMessage } from '@navette-js/panels';
import { e } from '@navette-js/support/ui';

/** Navette's own wording of its emails (some in English) → the app's wording. Anything else is kept as it is. */
const WORDING: Record<string, string> = {
    'Verify Email Address': 'Confirme ton adresse e-mail',
    'Please click the button below to verify your email address.': 'Bienvenue sur Fonte. Confirme ton adresse e-mail pour terminer ton inscription et noter ta première séance.',
    'Please click the button below to verify your new email address.': 'Confirme ta nouvelle adresse e-mail pour qu\'elle remplace l\'ancienne sur ton compte.',
    'If you did not create an account, no further action is required.': 'Tu n\'as pas créé de compte ? Ignore ce message, rien ne sera fait.',
    'Reset Password Notification': 'Choisis un nouveau mot de passe',
    'You are receiving this email because we received a password reset request for your account.': 'Une demande de nouveau mot de passe a été faite pour ton compte. Clique sur le bouton pour en choisir un.',
    'Reset Password': 'Choisir un nouveau mot de passe',
    'This password reset link will expire in 60 minutes.': 'Ce lien est valable 60 minutes.',
    'If you did not request a password reset, no further action is required.': 'Tu n\'as rien demandé ? Ignore ce message : ton mot de passe ne change pas.',
    'This link will expire in 60 minutes.': 'Ce lien est valable 60 minutes.',
    'If you did not request this change, no further action is required.': 'Tu n\'as rien demandé ? Ignore ce message.',
    "Here's your sign-in code": 'Ton code de connexion',
    'Your email address is being changed': 'Ton adresse e-mail va changer',
    'Block Email Change': 'Bloquer le changement',
    'If you did not make this request, please contact us immediately.': 'Si tu n\'es pas à l\'origine de cette demande, bloque le changement et change ton mot de passe.',
};

const PATTERNS: [RegExp, (...groups: string[]) => string][] = [
    [/^Your sign-in code is: (\S+)$/, (code) => `Ton code de connexion : ${code}`],
    [/^This code will expire in a minute\.$/, () => 'Il est valable une minute.'],
    [/^This code will expire in (\d+) minutes\.$/, (minutes) => `Il est valable ${minutes} minutes.`],
    [/^Once verified, the new email address on your account will be: (.+)\.$/, (email) => `Une fois confirmée, ta nouvelle adresse sera : ${email}.`],
    [/^We received a request to change the email address associated with your account\. Your password was used to confirm this change\.$/, () => 'Une demande de changement de l\'adresse e-mail de ton compte a été faite, avec ton mot de passe.'],
    [/^You can block the change before it is verified by clicking the button below\.$/, () => 'Tant qu\'elle n\'est pas confirmée, tu peux la bloquer avec le bouton ci-dessous.'],
];

/** Button labels: an action, where the same English text as a subject would give a title. */
const BUTTONS: Record<string, string> = {
    'Verify Email Address': 'Confirmer mon adresse',
    'Reset Password': 'Choisir un nouveau mot de passe',
    'Block Email Change': 'Bloquer le changement',
};

export function translate(text: string): string {
    if (WORDING[text]) return WORDING[text];
    for (const [pattern, replace] of PATTERNS) {
        const match = pattern.exec(text);
        if (match) return replace(...match.slice(1));
    }
    return text;
}

export type Email = { to: string; subject: string; lines: string[]; action: { label: string; url: string } | null; outro: string[]; code: string | null };

/** The message in the app's wording; a sign-in code is taken apart to be shown large. */
export function prepare(message: MailMessage): Email {
    const lines = message.lines.map(translate);
    const code = message.lines.map((line) => /code[^:]*:\s*(\d{4,8})\b/i.exec(line)?.[1]).find(Boolean) ?? null;
    return {
        to: message.to,
        subject: translate(message.subject),
        lines: code ? lines.filter((line) => !line.includes(code)) : lines,
        action: message.action ? { label: BUTTONS[message.action.label] ?? translate(message.action.label), url: message.action.url } : null,
        outro: ((message as { outro?: string[] }).outro ?? []).map(translate),
        code,
    };
}

const app = () => process.env.APP_NAME ?? 'Fonte';
const site = () => (process.env.APP_URL ?? '').replace(/\/$/, '');

/** Plain text version, for the clients that do not show HTML. */
export function emailText(mail: Email): string {
    return [
        mail.subject,
        '',
        ...mail.lines,
        ...(mail.code ? ['', `Code : ${mail.code}`] : []),
        ...(mail.action ? ['', `${mail.action.label} :`, mail.action.url] : []),
        ...(mail.outro.length ? ['', ...mail.outro] : []),
        '',
        '--',
        `${app()}${site() ? ` · ${site()}` : ''}`,
    ].join('\n');
}

const BLUE = '#2563eb';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * HTML version: tables and inline styles, the only layout every mail client renders the same (Outlook, Gmail, Apple
 * Mail). `logo` is the image address: a `cid:` of an attached file, so it shows even when the site is not online.
 */
export function emailHtml(mail: Email, logo = 'cid:fonte-logo'): string {
    const p = (text: string, style = '') => `<p style="margin:0 0 16px;font:15px/1.6 ${FONT};color:#3f3f46;${style}">${e(text)}</p>`;
    const links = site().startsWith('https://')
        ? `<br><a href="${e(site())}/confidentialite" style="color:#71717a">Confidentialité</a> · <a href="${e(site())}/conditions" style="color:#71717a">Conditions d'utilisation</a>`
        : '';
    return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${e(mail.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${e(mail.lines[0] ?? mail.subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="padding:0 8px 20px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;"><img src="${e(logo)}" width="40" height="40" alt="" style="display:block;border:0;border-radius:10px;"></td>
        <td style="vertical-align:middle;padding-left:12px;font:600 20px/1 ${FONT};color:#18181b;letter-spacing:-.2px;">${e(app())}</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:32px;">
      <h1 style="margin:0 0 16px;font:600 22px/1.3 ${FONT};color:#18181b;">${e(mail.subject)}</h1>
      ${mail.lines.map((line) => p(line)).join('\n      ')}
      ${mail.code ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;"><tr><td style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:16px 24px;font:600 32px/1 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;letter-spacing:8px;color:#1d4ed8;">${e(mail.code)}</td></tr></table>` : ''}
      ${mail.action ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="background:${BLUE};border-radius:10px;">
        <a href="${e(mail.action.url)}" style="display:inline-block;padding:14px 24px;font:600 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:10px;">${e(mail.action.label)}</a>
      </td></tr></table>` : ''}
      ${mail.outro.map((line) => p(line, 'font-size:13px;color:#71717a;')).join('\n      ')}
      ${mail.action ? `<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid #f4f4f5;font:12px/1.5 ${FONT};color:#a1a1aa;">Le bouton ne marche pas ? Copie ce lien dans ton navigateur :<br><a href="${e(mail.action.url)}" style="color:#71717a;word-break:break-all;">${e(mail.action.url)}</a></p>` : ''}
    </td></tr>
    <tr><td align="center" style="padding:20px 8px 0;font:12px/1.6 ${FONT};color:#a1a1aa;">
      ${e(app())} · ton carnet de musculation<br>Tu reçois ce message parce que cette adresse est liée à un compte ${e(app())}.${links}
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;
}
