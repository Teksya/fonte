// Gym membership: connect a Fitness Park account and show the entry QR code.
// The QR is generated client-side (HMAC-SHA256 via Web Crypto) from number + externalId stored server-side.
import { Action } from '@navette-js/actions';
import { fillSchema, TextInput } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Callout, Html, Section, Text, type Schema } from '@navette-js/schemas';
import { uid } from '../../context.ts';
import { db } from '../../database.ts';
import { fpConnect, fpDisconnect, fpStatus, fpQRCredentials } from '../../fitnesspark.ts';

export class Salle extends Page {
    static slug = 'salle';
    static title = 'Ma salle';
    static navigationIcon = 'o-building-office';
    static navigationGroup = 'Réglages';
    static navigationSort = 2;

    data: Record<string, unknown> = {};
    _fpConnected = false;
    _fpEmail = '';
    _fpNumber = '';
    _fpExternalId = '';

    async boot(): Promise<void> {
        await super.boot();
        const status = await fpStatus(uid());
        this._fpConnected = status.connected;
        this._fpEmail = status.email ?? '';
        if (status.connected) {
            const qr = await fpQRCredentials(uid());
            if (qr) {
                this._fpNumber = qr.number;
                this._fpExternalId = qr.externalId;
            }
        }
    }

    async mount(): Promise<void> {
        fillSchema(this.getSchema('form'), this.data);
    }

    contentSchema(schema: Schema): Schema {
        if (this._fpConnected) {
            return schema.components([
                Section.make('Fitness Park')
                    .aside()
                    .icon('o-building-office')
                    .description(`Connecté avec ${this._fpEmail}`)
                    .schema([
                        Html.make(() => qrWidget(this._fpNumber, this._fpExternalId)),
                        Actions.make([
                            Action.make('showQR').label('Plein écran').icon('o-arrows-pointing-out').url('/app/fitnesspark').openUrlInNewTab(),
                            Action.make('disconnect').label('Se déconnecter').icon('o-arrow-right-start-on-rectangle').color('danger')
                                .requiresConfirmation()
                                .modalDescription('Tu pourras te reconnecter quand tu veux.')
                                .action(async () => {
                                    await fpDisconnect(uid());
                                    this._fpConnected = false;
                                    this._fpEmail = '';
                                    this._fpNumber = '';
                                    this._fpExternalId = '';
                                    Notification.make().success().title('Déconnecté de Fitness Park').send();
                                }),
                        ]).key('fpActions'),
                    ]),
            ]);
        }

        return schema.components([
            Section.make('Fitness Park')
                .aside()
                .icon('o-building-office')
                .description('Connecte ton compte Fitness Park pour afficher ton QR code d\'entrée directement dans Fonte.')
                .schema([
                    TextInput.make('fp_email').label('E-mail Fitness Park').email(),
                    TextInput.make('fp_password').label('Mot de passe').password(),
                    Actions.make([
                        Action.make('fpConnect').label('Se connecter').icon('o-arrow-right-end-on-rectangle').color('primary')
                            .schema([])
                            .action(async () => {
                                const email = String(this.data.fp_email ?? '').trim();
                                const password = String(this.data.fp_password ?? '');
                                if (!email || !password) {
                                    Notification.make().danger().title('Renseigne ton e-mail et ton mot de passe.').send();
                                    return;
                                }
                                try {
                                    await fpConnect(uid(), email, password);
                                    Notification.make().success().title('Connecté à Fitness Park').send();
                                    this.redirect('/app/salle');
                                } catch (error: any) {
                                    Notification.make().danger().title('Connexion refusée').body(error?.message ?? 'Erreur inconnue').send();
                                }
                            }),
                    ]).key('fpConnectActions'),
                ]),
        ]);
    }
}

/** Inline HTML + JS that renders the QR code and refreshes it every 30 seconds. */
function qrWidget(number: string, externalId: string): string {
    if (!number || !externalId) return '<p style="color:var(--gray-500)">Données QR non disponibles.</p>';
    // Escape for safe embedding in JS string literals.
    const n = number.replace(/'/g, "\\'");
    const eid = externalId.replace(/'/g, "\\'");
    return `
<div id="fp-qr-container" style="text-align:center;padding:1rem 0">
    <canvas id="fp-qr-canvas" width="280" height="280" style="image-rendering:pixelated;border-radius:8px;background:#fff;max-width:280px"></canvas>
    <p style="margin-top:.5rem;font-size:.75rem;color:var(--gray-500)">Se met à jour toutes les 30 secondes</p>
</div>
<script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"><\/script>
<script>
(function(){
    const fpNumber = '${n}';
    const fpExternalId = '${eid}';
    async function render() {
        const t = Math.floor(Date.now() / 1000);
        const msg = 'QR1+' + t + '+' + fpExternalId;
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(fpNumber), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
        const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
        const json = JSON.stringify({ id: fpExternalId, sg: hex.slice(0, 6), t: t, v: 'QR1' });
        const qr = qrcode(0, 'M');
        qr.addData(json);
        qr.make();
        const count = qr.getModuleCount();
        const canvas = document.getElementById('fp-qr-canvas');
        if (!canvas) return;
        const size = 280;
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, size, size);
        const cell = size / (count + 8);
        const offset = cell * 4;
        ctx.fillStyle = '#000';
        for (let r = 0; r < count; r++)
            for (let c = 0; c < count; c++)
                if (qr.isDark(r, c))
                    ctx.fillRect(offset + c * cell, offset + r * cell, cell + .5, cell + .5);
    }
    render();
    setInterval(render, 30000);
})();
<\/script>`;
}
