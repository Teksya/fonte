// The page behind « Partager » in the iPhone app: /partage#<code>. The session template is in the fragment, which browsers
// keep to themselves: the page decodes and shows it, and its button hands it to the app (fonte://partage?s=<code>).
// Same format as FonteKit/SharedRoutine.swift: base64url of {"v":1,"n":name,"i":[{"n","m","e","k","s","a","b","r","u"}]}.
import { e } from '@navette-js/support/ui';

const SCRIPT = `
(function () {
    var root = document.getElementById('routine');
    var button = document.getElementById('open');
    function el(tag, text, cls) { var node = document.createElement(tag); node.textContent = text; if (cls) node.className = cls; return node; }
    function clock(s) { return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
    function read(code) {
        if (!/^[A-Za-z0-9_-]{1,20000}$/.test(code)) return null;
        try {
            var bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); });
            var data = JSON.parse(new TextDecoder().decode(bytes));
            return data && data.v === 1 && Array.isArray(data.i) && data.i.length ? data : null;
        } catch (error) { return null; }
    }
    function show() {
        var code = location.hash.slice(1);
        var data = read(code);
        root.textContent = '';
        button.hidden = !data;
        if (!data) {
            root.append(el('h1', 'Lien incomplet'), el('p', 'Ce lien ne contient pas de séance type lisible. Demande à la personne de le renvoyer.'));
            return;
        }
        var units = { time: 'sec', cardio: 'min' };
        var list = el('ul', '');
        data.i.slice(0, 30).forEach(function (item) {
            var sets = Number(item.s) || 0, min = Number(item.a) || 0, max = Number(item.b) || 0;
            var row = el('li', '');
            row.append(el('span', String(item.n || ''), 'ex'),
                el('span', sets + ' × ' + (min === max ? min : min + '–' + max) + ' ' + (units[item.k] || 'reps') + ' · repos ' + clock(Number(item.r) || 0), 'set'));
            list.append(row);
        });
        root.append(el('p', 'Séance type partagée', 'sub'), el('h1', String(data.n || 'Séance partagée')), list);
        button.href = 'fonte://partage?s=' + code;
    }
    addEventListener('hashchange', show);
    show();
})();`;

export function sharedRoutinePage(): string {
    const app = e(process.env.APP_NAME ?? 'Fonte');
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Séance type partagée - ${app}</title><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta property="og:title" content="Une séance type sur ${app}"><meta property="og:description" content="Ouvre le lien pour voir les exercices et l'ajouter à ta rotation.">
<link rel="icon" href="/icons/favicon-32.png">
<style>
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f4f5;color:#18181b}
main{max-width:32rem;margin:0 auto;padding:1.5rem 1rem 3rem}
.brand{display:inline-flex;align-items:center;gap:.5rem;color:inherit;text-decoration:none;font-weight:600;margin-bottom:1.5rem}
.brand img{width:28px;height:28px;border-radius:8px}
section{background:#fff;border:1px solid rgba(24,24,27,.08);border-radius:16px;padding:1.25rem}
h1{margin:0;font-size:1.5rem;line-height:1.25;font-weight:600;overflow-wrap:anywhere}
.sub,.set,.help{color:#71717a;font-size:.875rem}.sub{margin:0 0 .25rem}
ul{list-style:none;margin:1rem 0 0;padding:0}
li{padding:.625rem 0;border-top:1px solid rgba(113,113,122,.2);display:flex;flex-direction:column}
.ex{font-weight:500;overflow-wrap:anywhere}.set{font-variant-numeric:tabular-nums}
.open{display:block;margin-top:1rem;padding:.875rem;border-radius:12px;background:#2563eb;color:#fff;text-align:center;text-decoration:none;font-weight:600}
.open[hidden]{display:none}
.help{margin:1rem 0 0}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#e4e4e7}section{background:#18181b;border-color:rgba(161,161,170,.2)}.sub,.set,.help{color:#a1a1aa}}
</style></head><body><main>
<a class="brand" href="/app"><img src="/icons/icon-192.png" alt="">${app}</a>
<section id="routine"><noscript>Active JavaScript pour voir cette séance type.</noscript></section>
<a class="open" id="open" hidden href="#">Ouvrir dans l'app iPhone</a>
<p class="help">Il faut l'app ${app} sur l'iPhone. Le contenu du lien reste dans ton navigateur : il n'est pas envoyé au site.</p>
</main><script>${SCRIPT}</script></body></html>`;
}
