// SMTP settings: the server in SMTP_URL, the account apart (or in the URL), so a password with « # » or « @ » just works.
import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smtpOptions } from '../src/mail.ts';

test('the SMTP account is read apart from the server, whatever its characters', () => {
    assert.equal(smtpOptions({}), null, 'no SMTP_URL: emails go to MAIL_LOG');
    assert.deepEqual(smtpOptions({ SMTP_URL: 'smtps://mail.example.fr:465', SMTP_USER: 'no-reply@example.fr', SMTP_PASSWORD: 'a#b@c:d' }),
        { host: 'mail.example.fr', port: 465, secure: true, auth: { user: 'no-reply@example.fr', pass: 'a#b@c:d' } });
    assert.deepEqual(smtpOptions({ SMTP_URL: 'smtp://mail.example.fr' }), { host: 'mail.example.fr', port: 587, secure: false });
    assert.deepEqual(smtpOptions({ SMTP_URL: 'smtps://no-reply%40example.fr:p%23ss@mail.example.fr' })!.auth, { user: 'no-reply@example.fr', pass: 'p#ss' });
});

test('the emails of Navette come in French, as HTML with the logo and a button, and as plain text', async () => {
    const { emailHtml, emailText, prepare } = await import('../src/mailTemplate.ts');
    const reset = prepare({
        to: 'a@example.fr', subject: 'Reset Password Notification',
        lines: ['You are receiving this email because we received a password reset request for your account.'],
        action: { label: 'Reset Password', url: 'https://fonte.example/app/reset?token=a&b=<x>' },
        outro: ['This password reset link will expire in 60 minutes.'],
    } as any);
    assert.equal(reset.subject, 'Choisis un nouveau mot de passe');
    assert.equal(reset.action!.label, 'Choisir un nouveau mot de passe');
    assert.deepEqual(reset.outro, ['Ce lien est valable 60 minutes.']);
    const html = emailHtml(reset);
    assert.match(html, /src="cid:fonte-logo"/);
    assert.match(html, /token=a&amp;b=&lt;x&gt;/, 'the link is escaped');
    assert.doesNotMatch(html, /<x>/);
    assert.match(emailText(reset), /Choisir un nouveau mot de passe :\nhttps:\/\/fonte\.example/);

    const verify = prepare({ to: 'a@example.fr', subject: 'Verify Email Address', lines: ['Please click the button below to verify your email address.'], action: { label: 'Verify Email Address', url: 'https://x' } } as any);
    assert.deepEqual([verify.subject, verify.action!.label], ['Confirme ton adresse e-mail', 'Confirmer mon adresse']);

    const code = prepare({ to: 'a@example.fr', subject: "Here's your sign-in code", lines: ['Your sign-in code is: 482913', 'This code will expire in 5 minutes.'] } as any);
    assert.equal(code.code, '482913');
    assert.deepEqual(code.lines, ['Il est valable 5 minutes.']);
    assert.match(emailHtml(code), /482913/);
});
