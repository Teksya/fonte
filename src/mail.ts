// Emails of the panel (password reset, email verification, codes of two-factor authentication), in the app's wording
// and as HTML (src/mailTemplate.ts). With SMTP_URL in .env they are really sent; without it (development, tests) they
// are written to MAIL_LOG, and the last one to storage/mail-last.html, to look at it in a browser.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import nodemailer from 'nodemailer';
import type { Mailer } from '@navette-js/panels';
import { emailHtml, emailText, prepare } from './mailTemplate.ts';

/**
 * Connection settings from .env: SMTP_URL gives the server (smtps://host:465, or smtp://host:587 upgraded to TLS), and
 * SMTP_USER / SMTP_PASSWORD the account, kept apart so a password with « # », « @ » or « : » needs no encoding. An account
 * written in the URL itself (smtps://user:password@host) still works.
 */
export function smtpOptions(env: NodeJS.ProcessEnv = process.env) {
    const raw = env.SMTP_URL?.trim();
    if (!raw) return null;
    const url = new URL(raw);
    const secure = url.protocol === 'smtps:';
    const user = env.SMTP_USER?.trim() || decodeURIComponent(url.username);
    const pass = env.SMTP_PASSWORD ?? decodeURIComponent(url.password);
    return {
        host: url.hostname,
        port: Number(url.port) || (secure ? 465 : 587),
        secure,
        ...(user ? { auth: { user, pass } } : {}),
    };
}

/** The logo of the emails, attached to each of them (shown even when the site is not reachable from the mailbox). */
const LOGO = resolve('public/icons/icon-192.png');

export function appMailer(): Mailer {
    const options = smtpOptions();
    if (!options) {
        const log = process.env.MAIL_LOG ?? 'storage/mail.log';
        return {
            async send(message) {
                const mail = prepare(message);
                mkdirSync(dirname(log), { recursive: true });
                appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...mail }) + '\n');
                writeFileSync(join(dirname(log), 'mail-last.html'), emailHtml(mail, '/icons/icon-192.png'));
            },
        };
    }
    const transport = nodemailer.createTransport(options);
    // The sender must be an address the SMTP service accepts for this domain.
    const from = process.env.MAIL_FROM?.trim() || `${process.env.APP_NAME ?? 'Fonte'} <no-reply@${new URL(process.env.APP_URL ?? 'http://localhost').hostname}>`;
    return {
        async send(message) {
            const mail = prepare(message);
            await transport.sendMail({
                from, to: mail.to, subject: mail.subject,
                text: emailText(mail),
                html: emailHtml(mail),
                attachments: [{ filename: 'fonte.png', path: LOGO, cid: 'fonte-logo' }],
            });
        },
    };
}
