// Emails of the panel (password reset, email verification, codes of two-factor authentication).
// With SMTP_URL in .env they are really sent; without it (development, tests) they are written to MAIL_LOG.
import nodemailer from 'nodemailer';
import { fileMailer, mailText, type Mailer } from '@navette-js/panels';

export function appMailer(): Mailer {
    const url = process.env.SMTP_URL?.trim();
    if (!url) return fileMailer(process.env.MAIL_LOG ?? 'storage/mail.log');
    // smtps://user:password@smtp.example.com:465 (or smtp://…:587, upgraded to TLS by the server).
    const transport = nodemailer.createTransport(url);
    // The sender must be an address the SMTP service accepts for this domain.
    const from = process.env.MAIL_FROM?.trim() || `${process.env.APP_NAME ?? 'Fonte'} <no-reply@${new URL(process.env.APP_URL ?? 'http://localhost').hostname}>`;
    return {
        async send(message) {
            await transport.sendMail({ from, to: message.to, subject: message.subject, text: mailText(message) });
        },
    };
}
