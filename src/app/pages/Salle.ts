// Gym membership: connect a Fitness Park account and show the entry QR code.
// The QR is generated client-side (HMAC-SHA256 via Web Crypto) from number + externalId stored server-side.
import { Action } from '@navette-js/actions';
import { TextInput } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Html, Section, type Schema } from '@navette-js/schemas';
import { uid } from '../../context.ts';
import { fpConnect, fpImport, fpDisconnect, fpStatus, fpQRCredentials } from '../../fitnesspark.ts';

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
                    Actions.make([
                        Action.make('fpConnect').label('Se connecter').icon('o-arrow-right-end-on-rectangle').color('primary')
                            .modalHeading('Compte Fitness Park')
                            .modalDescription('Tes identifiants servent une seule fois pour récupérer ton QR. Ils sont stockés chiffrés sur le serveur Fonte.')
                            .schema([
                                TextInput.make('fp_email').label('E-mail Fitness Park').email().required(),
                                TextInput.make('fp_password').label('Mot de passe').password().required(),
                            ])
                            .modalSubmitActionLabel('Se connecter')
                            .action(async ({ data }: any) => {
                                const email = String(data.fp_email ?? '').trim();
                                const password = String(data.fp_password ?? '');
                                if (!email || !password) {
                                    Notification.make().danger().title('Renseigne ton e-mail et ton mot de passe.').send();
                                    return;
                                }
                                try {
                                    await fpConnect(uid(), email, password);
                                    Notification.make().success().title('Connecté à Fitness Park').send();
                                    this.redirect('/app/salle');
                                } catch (error: any) {
                                    Notification.make().danger().title('Connexion refusée')
                                        .body(`${error?.message ?? 'Erreur inconnue'} — si Fitness Park bloque le serveur, utilise l'import manuel.`).send();
                                }
                            }),
                        Action.make('fpImport').label('Import manuel').icon('o-clipboard-document').color('gray')
                            .modalHeading('Import manuel')
                            .modalDescription('Récupère number et externalId avec le client Python sur PC, puis colle-les ici.')
                            .schema([
                                TextInput.make('number').label('number (ton numéro de membre)').required(),
                                TextInput.make('externalId').label('externalId').required(),
                            ])
                            .modalSubmitActionLabel('Importer')
                            .action(async ({ data }: any) => {
                                try {
                                    await fpImport(uid(), String(data.number ?? ''), String(data.externalId ?? ''));
                                    Notification.make().success().title('QR importé').send();
                                    this.redirect('/app/salle');
                                } catch (error: any) {
                                    Notification.make().danger().title('Import impossible').body(error?.message ?? 'Erreur inconnue').send();
                                }
                            }),
                    ]).key('fpConnectActions'),
                ]),
        ]);
    }
}

function qrWidget(number: string, externalId: string): string {
    if (!number || !externalId) return '<p style="color:var(--gray-500)">Données QR non disponibles.</p>';
    const n = number.replace(/'/g, "\\'");
    const eid = externalId.replace(/'/g, "\\'");
    return `
<style>
#fp-overlay{display:none;position:fixed;inset:0;z-index:99999;background:#fff;flex-direction:column;align-items:center;justify-content:center}
#fp-overlay.open{display:flex}
#fp-overlay canvas{image-rendering:pixelated;width:min(80vw,80vh);height:min(80vw,80vh)}
#fp-overlay .close{position:absolute;top:1rem;right:1rem;font-size:2rem;background:none;border:none;cursor:pointer;color:#333;line-height:1}
</style>
<div id="fp-qr-container" style="text-align:center;padding:1rem 0">
    <canvas id="fp-qr-canvas" width="280" height="280" style="image-rendering:pixelated;border-radius:8px;background:#fff;max-width:280px;cursor:pointer" title="Agrandir"></canvas>
    <p style="margin-top:.5rem;font-size:.75rem;color:var(--gray-500)">Touche le QR pour l'agrandir</p>
</div>
<div id="fp-overlay">
    <button class="close" aria-label="Fermer">&times;</button>
    <canvas id="fp-qr-big" width="600" height="600"></canvas>
</div>
<script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"><\/script>
<script>
(function(){
    const fpNumber = '${n}';
    const fpExternalId = '${eid}';
    const overlay = document.getElementById('fp-overlay');
    document.getElementById('fp-qr-canvas').addEventListener('click', function(){ overlay.classList.add('open'); renderBig(); });
    overlay.querySelector('.close').addEventListener('click', function(){ overlay.classList.remove('open'); });
    overlay.addEventListener('click', function(e){ if(e.target===overlay) overlay.classList.remove('open'); });
    document.addEventListener('keydown', function(e){ if(e.key==='Escape') overlay.classList.remove('open'); });

    async function hmacQR(extId, num) {
        const t = Math.floor(Date.now() / 1000);
        const msg = 'QR1+' + t + '+' + extId;
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(num), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
        const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
        return JSON.stringify({ id: extId, sg: hex.slice(0, 6), t: t, v: 'QR1' });
    }

    function drawQR(canvasId, size, json) {
        const qr = qrcode(0, 'M'); qr.addData(json); qr.make();
        const count = qr.getModuleCount();
        const canvas = document.getElementById(canvasId); if (!canvas) return;
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
        const cell = size / (count + 8), offset = cell * 4;
        ctx.fillStyle = '#000';
        for (let r = 0; r < count; r++)
            for (let c = 0; c < count; c++)
                if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell + .5, cell + .5);
    }

    async function render() { const json = await hmacQR(fpExternalId, fpNumber); drawQR('fp-qr-canvas', 280, json); }
    async function renderBig() { const json = await hmacQR(fpExternalId, fpNumber); drawQR('fp-qr-big', 600, json); }
    render(); setInterval(render, 30000);
})();
<\/script>`;
}
