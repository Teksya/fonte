// Switch for the rest notifications of this device (Web Push). Built with Navette's buttons; the states come from the browser.
import { Component } from '@navette-js/schemas';
import { e } from '@navette-js/support';
import { button } from '@navette-js/support/ui';
import { vapidPublicKey } from '../../push.ts';

export class PushToggle extends Component {
    static make(): PushToggle {
        return new PushToggle();
    }

    async toHtml(): Promise<string> {
        const key = vapidPublicKey();
        if (!key) return '<p style="opacity:.7">Notifications non configurées sur le serveur (clés VAPID absentes du fichier .env).</p>';
        const text = (state: string, html: string) => `<p x-show="state === '${state}'" x-cloak style="margin:0 0 .6rem">${html}</p>`;
        return `<div x-data="{
        state: 'loading', busy: false, error: null,
        async init() {
            for (let i = 0; i < 40 && !window.Muscu; i++) await new Promise((r) => setTimeout(r, 100));
            if (!window.Muscu) { this.state = 'unsupported'; return }
            const support = window.Muscu.pushSupport();
            this.state = support === 'granted' ? ((await window.Muscu.pushSubscription()) ? 'on' : 'default') : support;
        },
        async enable() {
            this.busy = true; this.error = null;
            try { this.state = (await window.Muscu.enablePush('${e(key)}')) === 'granted' ? 'on' : 'denied' }
            catch (err) { this.error = 'Activation impossible sur cet appareil.' }
            this.busy = false;
        },
        async disable() { this.busy = true; await window.Muscu.disablePush(); this.state = 'default'; this.busy = false },
        async test() { this.busy = true; const r = await window.Muscu.testPush(); this.error = r.ok ? null : 'Aucun appareil abonné.'; this.busy = false },
    }">
    ${text('loading', 'Vérification…')}
    ${text('on', 'Activées sur cet appareil : tu reçois une notification à la fin de chaque repos, même téléphone verrouillé.')}
    ${text('default', 'Reçois une notification à la fin de chaque repos, même téléphone en poche.')}
    ${text('denied', 'Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur (iPhone : Réglages › Notifications › Fonte), puis recharge la page.')}
    ${text('install', 'Sur iPhone, installe d’abord Fonte sur l’écran d’accueil (voir ci-dessus), puis ouvre l’application installée pour activer les notifications.')}
    ${text('unsupported', 'Ce navigateur ne gère pas les notifications.')}
    <div style="display:flex;gap:.5rem;flex-wrap:wrap">
        <span x-show="state === 'default'">${button({ color: 'primary', icon: 'o-bell', attributes: { type: 'button', 'x-on:click': 'enable()', ':disabled': 'busy' } }, 'Activer les notifications')}</span>
        <span x-show="state === 'on'" x-cloak>${button({ color: 'gray', icon: 'o-paper-airplane', attributes: { type: 'button', 'x-on:click': 'test()', ':disabled': 'busy' } }, 'Envoyer un test')}</span>
        <span x-show="state === 'on'" x-cloak>${button({ color: 'gray', outlined: true, icon: 'o-bell-slash', attributes: { type: 'button', 'x-on:click': 'disable()', ':disabled': 'busy' } }, 'Désactiver')}</span>
    </div>
    <p x-show="error" x-text="error" x-cloak style="color:#dc2626;margin:.5rem 0 0"></p>
</div>`;
    }
}
