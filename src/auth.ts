// Sign-in pages (login, registration, password reset, email verification): Navette's own forms on the right, and a
// panel on the left with the brand and one line about the page, drawn through the simple layout's render hooks.
import { EmailVerificationPrompt, Login, Notification, Register, RequestPasswordReset, ResetPassword } from '@navette-js/panels';
import { e, icon } from '@navette-js/support';
import { WireError } from '@navette-js/wire';

/** Sign-in page in the app's voice (tutoiement), like every other page. */
export class FonteLogin extends Login {
    getHeading(): string {
        return this.isUndertakingMultiFactorAuthentication() ? super.getHeading() : 'Content de te revoir';
    }
}

/** « Renvoyer l'e-mail » when the mail server fails: says so, and who can confirm the address instead. */
export class FonteEmailVerification extends EmailVerificationPrompt {
    async mountAction(name: string): Promise<void> {
        try {
            await super.mountAction(name);
        } catch (error) {
            if (error instanceof WireError) throw error;
            console.error('E-mail de confirmation non envoyé :', error);
            Notification.make().danger().title('L\'e-mail n\'est pas parti').body('L\'envoi est en panne. L\'administrateur du site peut confirmer ton adresse à la main.').send();
        }
    }
}

type Copy = { title: string; text: string; icon: string };

const COPY: [new (...args: any[]) => unknown, Copy][] = [
    [Login, { title: 'Chaque série notée, chaque progrès visible', text: 'Connecte-toi pour reprendre ta séance, tes charges et ton suivi là où tu les as laissés.', icon: 'o-arrow-right-end-on-rectangle' }],
    [Register, { title: 'Note chaque série, vois chaque progrès', text: 'Programmes, charges à viser, suivi du corps et de la nutrition, du premier entraînement aux années de salle. Gratuit et sans publicité.', icon: 'o-user-plus' }],
    [RequestPasswordReset, { title: 'Ça arrive à tout le monde', text: 'Indique ton adresse : tu reçois un lien pour choisir un nouveau mot de passe.', icon: 'o-key' }],
    [ResetPassword, { title: 'Un nouveau mot de passe, et on y retourne', text: 'Au moins 8 caractères. Tes séances t\'attendent.', icon: 'o-lock-closed' }],
    [EmailVerificationPrompt, { title: 'Plus qu\'une étape', text: 'Ouvre le lien reçu par e-mail pour confirmer ton adresse et commencer. Rien reçu ? L\'administrateur du site peut la confirmer pour toi.', icon: 'o-envelope' }],
];

/** The text of the sign-in page being displayed, or null on any other page of the simple layout. */
function copyFor(scopes: unknown[]): Copy | null {
    for (const scope of scopes) {
        if (typeof scope !== 'function') continue;
        for (const [page, copy] of COPY) if (scope === page || scope.prototype instanceof page) return copy;
    }
    return null;
}

// The brand mark in white: the weight plate of the logo, for the blue panel.
const MARK = '<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#fff"/><circle cx="16" cy="16" r="8.8" fill="none" stroke="#1d4ed8" stroke-opacity=".5" stroke-width="1.6"/><circle cx="16" cy="16" r="2.8" fill="#1d4ed8"/></svg>';
// The same plate, large and faint, as the motif of the panel.
const PLATE = '<svg class="fx-auth-plate" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" fill="none" stroke="currentColor" stroke-width=".6"/><circle cx="50" cy="50" r="33" fill="none" stroke="currentColor" stroke-width=".6"/><circle cx="50" cy="50" r="27" fill="none" stroke="currentColor" stroke-width=".6"/><circle cx="50" cy="50" r="9" fill="none" stroke="currentColor" stroke-width=".6"/></svg>';

/** Photos behind the blue (public/images/auth/): people training in a club, free under the Pexels license; one is drawn
 * at each display. */
export const AUTH_PHOTOS = [
    { file: '1.jpg', author: 'Vika Glitter', site: 'Pexels', url: 'https://www.pexels.com/photo/28731791/' },
    { file: '2.jpg', author: 'iram shehzad', site: 'Pexels', url: 'https://www.pexels.com/photo/37208480/' },
    { file: '3.jpg', author: 'iram shehzad', site: 'Pexels', url: 'https://www.pexels.com/photo/37570727/' },
    { file: '4.jpg', author: 'Estefania Milazzo', site: 'Pexels', url: 'https://www.pexels.com/photo/37906857/' },
    { file: '5.jpg', author: 'Doğu Tuncer', site: 'Pexels', url: 'https://www.pexels.com/photo/17210045/' },
    { file: '6.jpg', author: 'foad shariyati', site: 'Pexels', url: 'https://www.pexels.com/photo/29850906/' },
    { file: '7.jpg', author: 'Ketut Subiyanto', site: 'Pexels', url: 'https://www.pexels.com/photo/4853698/' },
    { file: '8.jpg', author: 'Bulat843', site: 'Pexels', url: 'https://www.pexels.com/photo/37785325/' },
    { file: '9.jpg', author: 'Alan Quirván', site: 'Pexels', url: 'https://www.pexels.com/photo/14541153/' },
    { file: '10.jpg', author: 'Abdullah Shahid', site: 'Pexels', url: 'https://www.pexels.com/photo/16640773/' },
    { file: '11.jpg', author: 'foad shariyati', site: 'Pexels', url: 'https://www.pexels.com/photo/29526373/' },
    { file: '12.jpg', author: 'foad shariyati', site: 'Pexels', url: 'https://www.pexels.com/photo/29850903/' },
    { file: '13.jpg', author: 'foad shariyati', site: 'Pexels', url: 'https://www.pexels.com/photo/30672395/' },
    { file: '14.jpg', author: 'Firman Marek_Brew', site: 'Pexels', url: 'https://www.pexels.com/photo/40032740/' },
    { file: '15.jpg', author: 'Ivan S', site: 'Pexels', url: 'https://www.pexels.com/photo/4162476/' },
    { file: '16.jpg', author: 'Antoni Shkraba', site: 'Pexels', url: 'https://www.pexels.com/photo/5878661/' },
    { file: '17.jpg', author: 'Gustavo Fring', site: 'Pexels', url: 'https://www.pexels.com/photo/6285181/' },
    { file: '18.jpg', author: 'Alesia Kozik', site: 'Pexels', url: 'https://www.pexels.com/photo/7293694/' },
];

// The browser draws the photo again at each display, never the one it showed last time (kept in localStorage), so two
// visits in a row always differ. It runs right after the panel, before it is painted.
const PICK_PHOTO = `<script>(() => {
    const aside = document.currentScript.previousElementSibling;
    const list = JSON.parse(aside.dataset.photos || '[]');
    if (list.length < 2) return;
    let last = -1;
    try { last = Number(localStorage.getItem('fonte:auth-photo') ?? -1); } catch {}
    let index = Math.floor(Math.random() * (last >= 0 && last < list.length ? list.length - 1 : list.length));
    if (last >= 0 && last < list.length && index >= last) index++;
    const photo = list[index];
    aside.style.setProperty('--fx-auth-photo', 'url("' + photo.src + '")');
    const credit = aside.querySelector('.fx-auth-credit');
    if (credit) { credit.href = photo.url; credit.textContent = 'Photo : ' + photo.author + ', ' + photo.site; }
    try { localStorage.setItem('fonte:auth-photo', String(index)); } catch {}
})();</script>`;

// Changes at each start: browsers keep static files for a day, so a replaced photo needs a new address.
const PHOTO_VERSION = Date.now().toString(36);

/** Left panel: brand at the top, the line of the page at the bottom, a photo of someone training behind the blue. */
export function authAside({ scopes }: { scopes: unknown[] }, random = Math.random): string | null {
    const copy = copyFor(scopes);
    if (!copy) return null;
    const app = e(process.env.APP_NAME ?? 'Fonte');
    const photo = AUTH_PHOTOS[Math.floor(random() * AUTH_PHOTOS.length) % AUTH_PHOTOS.length];
    const list = AUTH_PHOTOS.map((item) => ({ src: `/images/auth/${item.file}?v=${PHOTO_VERSION}`, author: item.author, site: item.site, url: item.url }));
    return `<aside class="fx-auth-aside" data-photos="${e(JSON.stringify(list))}" style="--fx-auth-photo: url('/images/auth/${photo.file}?v=${PHOTO_VERSION}')">
        ${PLATE}
        <div class="fx-auth-brand" aria-hidden="true">${MARK}<span>${app}</span></div>
        <div class="fx-auth-pitch" aria-hidden="true"><p class="fx-auth-title">${e(copy.title)}</p><p class="fx-auth-text">${e(copy.text)}</p></div>
        <a class="fx-auth-credit" href="${e(photo.url)}" target="_blank" rel="noopener">Photo : ${e(photo.author)}, ${e(photo.site)}</a>
    </aside>${PICK_PHOTO}`;
}

// The logo for the dark column (phones, where the blue panel is hidden): the plate on the app's blue.
const MARK_BLUE = '<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#2563eb"/><circle cx="16" cy="16" r="8.8" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.6"/><circle cx="16" cy="16" r="2.8" fill="#fff"/></svg>';

/** Above the heading of the form: the brand (phones only) and the icon tile of the page. */
export function authIcon({ scopes }: { scopes: unknown[] }): string | null {
    const copy = copyFor(scopes);
    if (!copy) return null;
    const app = e(process.env.APP_NAME ?? 'Fonte');
    return `<div class="fx-auth-mobile-brand">${MARK_BLUE}<span>${app}</span></div><div class="fx-auth-icon">${icon(copy.icon, { size: 'md' })}</div>`;
}

/** Bottom of the form column: the year and the legal pages. */
export function authFooter({ scopes }: { scopes: unknown[] }): string | null {
    if (!copyFor(scopes)) return null;
    const app = e(process.env.APP_NAME ?? 'Fonte');
    return `<p class="fx-auth-footer">© ${new Date().getFullYear()} ${app} · <a href="/confidentialite" target="_blank" rel="noopener">Confidentialité</a> · <a href="/conditions" target="_blank" rel="noopener">Conditions d'utilisation</a> · <a href="/mentions-legales" target="_blank" rel="noopener">Mentions légales</a></p>`;
}
