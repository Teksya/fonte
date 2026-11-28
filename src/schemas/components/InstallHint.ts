// "Install the app" help, adapted to the phone and the browser (read from the user agent in the browser). Hidden when the
// app already runs installed; on the workout page it can be dismissed for 7 days. Built with Navette's callout and buttons.
import { Component } from '@navette-js/schemas';
import { button, callout } from '@navette-js/support/ui';

const steps = (lines: string[]) => `<ol style="margin:.35rem 0 0;padding-left:1.2rem;list-style:decimal;line-height:1.6">${lines.map((l) => `<li>${l}</li>`).join('')}</ol>`;

export class InstallHint extends Component {
    private place: 'seance' | 'settings' = 'seance';

    static make(place: 'seance' | 'settings'): InstallHint {
        const component = new InstallHint();
        component.place = place;
        return component;
    }

    async toHtml(): Promise<string> {
        const dismissible = this.place === 'seance';
        const body = `
<div x-show="p" x-cloak>
    <template x-if="p && p.os === 'ios' && p.browser === 'safari'"><div>${steps(['Touche le bouton <strong>Partager</strong> (le carré avec une flèche vers le haut).', 'Fais défiler et choisis <strong>« Sur l’écran d’accueil »</strong>.', 'Touche <strong>Ajouter</strong>.'])}</div></template>
    <template x-if="p && p.os === 'ios' && ['chrome', 'edge', 'firefox'].includes(p.browser) && p.version >= 16"><div>${steps(['Touche le bouton <strong>Partager</strong> (dans la barre d’adresse, ou dans le menu ⋯).', 'Choisis <strong>« Sur l’écran d’accueil »</strong>, puis <strong>Ajouter</strong>.'])}</div></template>
    <template x-if="p && p.os === 'ios' && (p.browser === 'other' || (p.browser !== 'safari' && p.version < 16))"><div>${steps(['Ouvre cette page dans <strong>Safari</strong> (menu ⋯ › « Ouvrir dans Safari »).', 'Puis <strong>Partager</strong> › <strong>« Sur l’écran d’accueil »</strong>.'])}</div></template>
    <template x-if="p && p.os === 'android' && canPrompt"><div style="margin-top:.4rem">Un appui suffit :</div></template>
    <template x-if="p && p.os === 'android' && !canPrompt && ['chrome', 'edge', 'opera', 'other'].includes(p.browser)"><div>${steps(['Ouvre le menu <strong>⋮</strong> en haut à droite.', 'Choisis <strong>« Installer l’application »</strong> (ou « Ajouter à l’écran d’accueil »).'])}</div></template>
    <template x-if="p && p.os === 'android' && p.browser === 'samsung'"><div>${steps(['Ouvre le menu <strong>☰</strong> en bas.', 'Choisis <strong>« Ajouter la page à »</strong> › <strong>« Écran d’accueil »</strong>.'])}</div></template>
    <template x-if="p && p.os === 'android' && p.browser === 'firefox'"><div>${steps(['Ouvre le menu <strong>⋮</strong>.', 'Choisis <strong>« Installer »</strong>.'])}</div></template>
    <template x-if="p && p.os === 'desktop' && !canPrompt && ['chrome', 'edge'].includes(p.browser)"><div>${steps(['Clique sur l’icône d’installation à droite de la barre d’adresse.'])}</div></template>
    <template x-if="p && p.os === 'desktop' && p.browser === 'safari'"><div>${steps(['Menu <strong>Fichier</strong> › <strong>« Ajouter au Dock »</strong>.'])}</div></template>
    <template x-if="p && p.os === 'desktop' && ['firefox', 'other'].includes(p.browser)"><div style="margin-top:.35rem">Ce navigateur ne sait pas installer d’application : ouvre Fonte sur ton téléphone, ou dans Chrome ou Edge.</div></template>
</div>`;
        const footer = `<div style="display:flex;gap:.5rem;flex-wrap:wrap">
    <span x-show="canPrompt" x-cloak>${button({ color: 'primary', icon: 'o-arrow-down-tray', attributes: { type: 'button', 'x-on:click': 'install()' } }, 'Installer l’application')}</span>
    ${dismissible ? button({ color: 'gray', outlined: true, attributes: { type: 'button', 'x-on:click': 'dismiss()' } }, 'Plus tard') : ''}
</div>`;
        return `<div x-data="{
        p: null, show: false, canPrompt: false,
        async init() {
            for (let i = 0; i < 40 && !window.Muscu; i++) await new Promise((r) => setTimeout(r, 100));
            if (!window.Muscu || window.Muscu.isStandalone()) return;
            ${dismissible ? "if (Number(localStorage.getItem('muscu:install-hint')) > Date.now()) return;" : ''}
            this.p = window.Muscu.platform();
            this.canPrompt = window.Muscu.canPromptInstall();
            window.addEventListener('muscu:installable', () => { this.canPrompt = true });
            window.addEventListener('muscu:installed', () => { this.show = false });
            this.show = true;
        },
        async install() { if (await window.Muscu.promptInstall()) this.show = false },
        dismiss() { localStorage.setItem('muscu:install-hint', String(Date.now() + 7 * 86400000)); this.show = false },
    }" x-show="show" x-cloak>${callout({
            heading: 'Installe Fonte sur ton téléphone',
            description: 'Plein écran, ouverture en un geste, séance utilisable sans réseau et notification à la fin du repos (sur iPhone, l’installation est obligatoire pour les notifications).',
            color: 'primary',
            icon: 'o-device-phone-mobile',
            footer: body + footer,
        })}</div>`;
    }
}
