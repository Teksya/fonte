// Public pages (no sign-in): legal notice, privacy policy and terms of use. The publisher's and host's details come
// from .env (LEGAL_*, HOST_*), never guessed: an empty value is shown as « à compléter ». These texts describe what the
// application really does (data kept, recipients, cookies); update them with any change of that kind.
import { e } from '@navette-js/support/ui';
import { AUTH_PHOTOS } from './auth.ts';

const value = (name: string) => process.env[name]?.trim() || '';
const field = (name: string) => (value(name) ? e(value(name)) : '<mark>à compléter</mark>');
const app = () => e(process.env.APP_NAME ?? 'Fonte');
const url = () => e((process.env.APP_URL ?? '').replace(/\/$/, '') || 'cette adresse');
export const minAge = () => Number(process.env.MIN_AGE) || 15;
const UPDATED = '17 décembre 2026';

/** Publisher block, shared by the three pages. */
function publisher(): string {
    const identity = [value('LEGAL_STATUS') ? field('LEGAL_STATUS') : '', value('LEGAL_SIREN') ? `SIREN ${field('LEGAL_SIREN')}` : '', value('LEGAL_SIRET') ? `SIRET ${field('LEGAL_SIRET')}` : ''].filter(Boolean).join(' · ');
    return `${field('LEGAL_NAME')}${identity ? `<br>${identity}` : ''}<br>Adresse : ${field('LEGAL_ADDRESS')}<br>Téléphone : ${field('LEGAL_PHONE')}<br>E-mail : ${field('LEGAL_CONTACT')}`;
}

function page(title: string, body: string): string {
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} - ${app()}</title><link rel="icon" href="/icons/favicon-32.png">
<style>
body{margin:0;font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#fafafa;color:#27272a}
main{max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.75rem;line-height:1.25;font-weight:600;margin:1.5rem 0 .25rem}
h2{font-size:1.125rem;font-weight:600;margin:2rem 0 .5rem}
h3{font-size:1rem;font-weight:600;margin:1.25rem 0 .25rem}
p,li,td{color:#3f3f46}ul{padding-left:1.25rem}li{margin:.25rem 0}
table{width:100%;border-collapse:collapse;font-size:.9375rem;margin:.5rem 0}
th,td{text-align:left;vertical-align:top;padding:.5rem .75rem .5rem 0;border-top:1px solid rgba(113,113,122,.2)}
th{font-weight:600}
.meta{color:#71717a;font-size:.875rem}
a{color:#1d4ed8}mark{background:#fef3c7;padding:0 .25rem;border-radius:.25rem}
nav{display:flex;flex-wrap:wrap;gap:.5rem 1rem;font-size:.875rem}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#e4e4e7}p,li,td{color:#d4d4d8}.meta{color:#a1a1aa}a{color:#93c5fd}mark{background:#713f12;color:#fef3c7}th,td{border-color:rgba(161,161,170,.2)}}
</style></head><body><main>
<nav><a href="/app">${app()}</a><a href="/mentions-legales">Mentions légales</a><a href="/confidentialite">Confidentialité</a><a href="/conditions">Conditions d'utilisation</a></nav>
<h1>${e(title)}</h1><p class="meta">Dernière mise à jour : ${UPDATED}</p>
${body}
</main></body></html>`;
}

export function legalPage(): string {
    return page('Mentions légales', `
<p>Conformément à l'article 6 de la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l'économie numérique (LCEN), voici l'identité des personnes qui interviennent dans la publication de ${app()}, accessible à ${url()}.</p>

<h2>Éditeur et directeur de la publication</h2>
<p>${publisher()}</p>

<h2>Hébergement</h2>
<p>${field('HOST_NAME')}<br>Adresse : ${field('HOST_ADDRESS')}${value('HOST_NETWORK') ? `<br>${field('HOST_NETWORK')}` : ''}</p>
<p>Les données sont stockées en France.</p>

<h2>Propriété intellectuelle</h2>
<p>Le nom ${app()}, le logo, les textes, les programmes d'entraînement et le code de l'application appartiennent à l'éditeur, sauf les éléments suivants, utilisés sous leur propre licence :</p>
<ul>
<li>Le modèle 3D du corps humain : Z-Anatomy / BodyParts3D, adapté par Gymmetry, sous licence Creative Commons BY-SA 4.0.</li>
<li>Les valeurs nutritionnelles des aliments : table Ciqual de l'Anses, version 2025 (Anses. 2025. Table de composition nutritionnelle des aliments Ciqual), sous Licence Ouverte 2.0. Les portions courantes (un œuf, une tranche de pain) sont des repères de l'éditeur.</li>
<li>Les photos et descriptions d'exercices de la base libre free-exercise-db, placée dans le domaine public par ses auteurs.</li>
<li>Les photos des pages de connexion, sous licence Pexels : ${AUTH_PHOTOS.map((photo) => e(photo.author)).filter((name, index, all) => all.indexOf(name) === index).join(', ')}.</li>
<li>Les composants logiciels libres (Navette, Three.js et leurs dépendances), sous leurs licences respectives.</li>
</ul>
<p>Les contenus que tu ajoutes (séances, notes, photos) restent les tiens : voir les <a href="/conditions">conditions d'utilisation</a>.</p>

<h2>Signaler un contenu ou un problème</h2>
<p>Écris à ${field('LEGAL_CONTACT')}. Pour tes données personnelles, voir la <a href="/confidentialite">politique de confidentialité</a>.</p>
`);
}

export function privacyPage(): string {
    return page('Politique de confidentialité', `
<p>${app()} est un carnet d'entraînement de musculation et de nutrition. Cette page explique, conformément au règlement général sur la protection des données (RGPD) et à la loi Informatique et Libertés, quelles données sont traitées, pourquoi, sur quelle base, avec qui elles sont partagées, combien de temps elles sont gardées et comment exercer tes droits.</p>

<h2>1. Responsable du traitement</h2>
<p>${publisher()}</p>
<p>Il n'y a pas de délégué à la protection des données : pour toute question, écris à l'adresse ci-dessus.</p>

<h2>2. Données traitées</h2>
<table>
<tr><th>Catégorie</th><th>Données</th></tr>
<tr><td>Compte</td><td>Nom, adresse e-mail, mot de passe (stocké haché, jamais lisible), rôle, dates d'inscription, de vérification de l'adresse et de ton accord, réglages de double authentification si tu l'actives.</td></tr>
<tr><td>Profil</td><td>Prénom, sexe, année de naissance, taille, objectif, niveau, matériel, jours et heure d'entraînement, blessures ou contraintes que tu indiques.</td></tr>
<tr><td>Entraînement</td><td>Séances, séries, charges, répétitions, ressenti, notes, records, programmes, exercices.</td></tr>
<tr><td>Santé</td><td>Poids, mensurations, photos de progression, journal alimentaire (calories, protéines, glucides, lipides), besoins calculés, allergies et préférences alimentaires.</td></tr>
<tr><td>Coach IA</td><td>Tes messages, ses réponses, ses bilans, ce qu'il retient de toi, le nombre de demandes et de jetons utilisés par jour (pour les limites d'usage).</td></tr>
<tr><td>Profil public</td><td>Seulement si tu l'actives : pseudo, nom affiché, bio, photo de profil, et les parties que tu choisis de montrer.</td></tr>
<tr><td>Signalements</td><td>Si tu signales un profil public ou une réponse du coach : le motif, tes précisions et, si tu es connecté, ton compte. Ton adresse IP n'est pas conservée.</td></tr>
<tr><td>Technique</td><td>Les appareils abonnés aux notifications de fin de repos, les cookies et le stockage local décrits plus bas.</td></tr>
</table>
<p>Le poids, les mensurations, les photos et le journal alimentaire sont des <strong>données de santé</strong> au sens de l'article 9 du RGPD.</p>

<h2>3. Finalités et bases légales</h2>
<table>
<tr><th>Pourquoi</th><th>Base légale</th></tr>
<tr><td>Créer et gérer ton compte, enregistrer tes séances, calculer tes progrès et tes besoins, te proposer les charges suivantes.</td><td>Exécution du contrat (les <a href="/conditions">conditions d'utilisation</a>), article 6.1.b.</td></tr>
<tr><td>Garder et traiter tes données de santé (poids, mensurations, photos, alimentation).</td><td>Ton consentement explicite, donné à l'inscription (articles 6.1.a et 9.2.a). Tu peux le retirer à tout moment en supprimant ton compte.</td></tr>
<tr><td>Le coach IA : conversation, bilans, estimations de repas, plans de repas.</td><td>Ton consentement : le coach n'est activé qu'à ta demande, et se coupe dans Réglages.</td></tr>
<tr><td>Le profil public : une page visible sans compte par toute personne qui a le lien.</td><td>Ton consentement : il est privé par défaut, tu choisis ce qu'il montre et tu le désactives quand tu veux (page Profil public).</td></tr>
<tr><td>Les notifications de fin de repos.</td><td>Ton consentement, donné quand tu les actives sur ton appareil.</td></tr>
<tr><td>Sécurité : limite des tentatives de connexion, vérification de l'adresse e-mail, limites d'usage de l'IA, sauvegardes.</td><td>Intérêt légitime de l'éditeur à protéger le service et ses utilisateurs (article 6.1.f).</td></tr>
</table>
<p>Aucune donnée n'est vendue, louée ni utilisée pour de la publicité ou du profilage commercial. Aucune décision produisant des effets juridiques n'est prise de façon automatisée : les calculs et les conseils du coach sont des indications que tu restes libre de suivre.</p>

<h2>4. Destinataires et sous-traitants</h2>
<p>Tes données ne sont visibles que par toi, sauf ce que tu montres sur ton profil public si tu l'actives : il est alors visible par toute personne qui a le lien, sans compte. Il n'est pas proposé aux moteurs de recherche, et n'affiche jamais ton e-mail, ton poids, tes mensurations, tes photos de progression ni ton alimentation. L'éditeur, en tant qu'administrateur technique, peut y accéder uniquement pour assurer le fonctionnement et la sécurité du service, ou à ta demande.</p>
<table>
<tr><th>Qui</th><th>Ce qu'il reçoit</th><th>Où</th></tr>
<tr><td>Hébergement : ${field('HOST_NAME')}</td><td>Toutes les données, stockées sur le serveur.</td><td>France</td></tr>
<tr><td>Anthropic PBC, éditeur du modèle Claude</td><td>Seulement si le coach IA est actif pour ton compte : à chaque demande, ton profil, ton historique d'entraînement récent, tes besoins et ton alimentation récente, et ta question. Jamais tes photos, ton e-mail ni ton mot de passe.</td><td>États-Unis</td></tr>
<tr><td>Envoi des e-mails : ${field('MAIL_PROVIDER')}</td><td>Ton adresse e-mail et le contenu des messages de vérification, de mot de passe oublié et de double authentification.</td><td>${field('MAIL_LOCATION')}</td></tr>
<tr><td>Le service de notifications de ton navigateur (Google, Apple ou Mozilla)</td><td>Un identifiant d'abonnement et le texte « fin du repos », si tu actives les notifications.</td><td>Selon ton navigateur</td></tr>
<tr><td>GitHub (hébergeur des photos d'exercices de free-exercise-db)</td><td>Ton adresse IP, quand ton navigateur affiche une photo d'exercice.</td><td>États-Unis</td></tr>
</table>
<p><strong>Transferts hors de l'Union européenne.</strong> Les envois vers Anthropic et GitHub sont des transferts vers les États-Unis. Ils sont encadrés par les garanties prévues à l'article 46 du RGPD (clauses contractuelles types de la Commission européenne) ou par la décision d'adéquation de la Commission pour les entreprises certifiées au Data Privacy Framework. Selon ses conditions commerciales, Anthropic n'utilise pas les données envoyées par l'API pour entraîner ses modèles.</p>

<h2>5. Durées de conservation</h2>
<ul>
<li>Données du compte, de profil, d'entraînement, de santé et du coach : tant que ton compte existe. Elles sont effacées dès que tu le supprimes.</li>
<li>Copies de sauvegarde automatiques de la base : 14 jours, puis écrasées. Une donnée supprimée disparaît donc de toutes les copies en 14 jours au plus.</li>
<li>Copie de sécurité faite avant une restauration de sauvegarde que tu demandes : conservée sur le serveur, et effacée avec ton compte.</li>
<li>Compteurs d'usage de l'IA : tant que ton compte existe.</li>
<li>Signalements : tant que le compte signalé existe ; ceux que tu as faits perdent le lien avec ton compte quand tu le supprimes.</li>
<li>Données transmises à Anthropic : conservées par Anthropic pendant la durée prévue par ses conditions commerciales, puis supprimées.</li>
</ul>

<h2>6. Cookies et stockage local</h2>
<p>${app()} n'utilise que des traceurs strictement nécessaires à son fonctionnement, qui ne demandent pas de consentement (article 82 de la loi Informatique et Libertés) :</p>
<ul>
<li>un cookie de session signé, pour rester connecté ;</li>
<li>un cookie de protection contre les requêtes falsifiées (CSRF) ;</li>
<li>le stockage local du navigateur, pour le thème clair ou sombre, l'état du menu et la séance en cours, afin de continuer sans réseau.</li>
</ul>
<p>Aucun cookie publicitaire, de mesure d'audience ou de réseau social.</p>

<h2>7. Sécurité</h2>
<p>Connexion chiffrée (HTTPS), mots de passe hachés, limite des tentatives de connexion, vérification de l'adresse e-mail, double authentification au choix (application, code par e-mail ou clé de sécurité), photos privées servies par des liens signés et temporaires à leur seul propriétaire, sauvegardes quotidiennes. En cas de violation de données présentant un risque pour toi, la CNIL et les personnes concernées sont prévenues dans les délais prévus par le RGPD.</p>

<h2>8. Tes droits</h2>
<p>Tu disposes d'un droit d'accès, de rectification, d'effacement, de limitation, d'opposition, de portabilité et de retrait de ton consentement, ainsi que du droit de définir des directives sur le sort de tes données après ton décès.</p>
<ul>
<li><strong>Accès et portabilité</strong> : page « Mes données », « Télécharger ma sauvegarde » (fichier JSON complet) ou export de l'historique en CSV.</li>
<li><strong>Rectification</strong> : tout se modifie dans l'application, ton profil depuis Réglages.</li>
<li><strong>Effacement et retrait du consentement</strong> : Réglages, « Supprimer mon compte ». L'effacement est immédiat et complet.</li>
<li><strong>Coach IA</strong> : il se coupe à tout moment dans Réglages ; plus rien n'est alors envoyé à Anthropic.</li>
<li>Pour toute autre demande : ${field('LEGAL_CONTACT')}. Réponse sous un mois au plus.</li>
</ul>
<p>Si tu estimes que tes droits ne sont pas respectés, tu peux adresser une réclamation à la CNIL (www.cnil.fr, 3 place de Fontenoy, TSA 80715, 75334 Paris Cedex 07).</p>

<h2>9. Mineurs</h2>
<p>L'inscription est réservée aux personnes de ${minAge()} ans et plus.</p>

<h2>10. Modifications</h2>
<p>Cette politique peut évoluer, par exemple si un nouveau sous-traitant est utilisé. La date de mise à jour est indiquée en haut de la page ; en cas de changement important, tu en es informé dans l'application.</p>
`);
}

export function termsPage(): string {
    return page('Conditions d\'utilisation', `
<p>Ces conditions encadrent l'utilisation de ${app()}. En créant un compte, tu les acceptes.</p>

<h2>1. Éditeur</h2>
<p>${publisher()}</p>

<h2>2. Le service</h2>
<p>${app()} permet de noter ses séances de musculation, de suivre ses progrès, son poids, ses mensurations et son alimentation, d'utiliser des programmes d'entraînement et, si l'accès est ouvert pour ton compte, d'échanger avec un coach fondé sur l'intelligence artificielle (modèle Claude d'Anthropic).</p>
<p>Le service est fourni gratuitement, sans publicité. L'éditeur peut le faire évoluer, en ajouter ou en retirer des fonctions.</p>

<h2>3. Inscription et compte</h2>
<ul>
<li>L'inscription est réservée aux personnes de ${minAge()} ans et plus.</li>
<li>Tu donnes une adresse e-mail valide, que tu confirmes, et tu gardes ton mot de passe secret. Tout ce qui est fait avec ton compte est réputé fait par toi.</li>
<li>Un compte est personnel. Ne crée pas de compte au nom de quelqu'un d'autre.</li>
<li>Le coach IA est ouvert compte par compte par l'éditeur, sur demande, et soumis à des limites d'usage quotidiennes, car son coût est pris en charge par l'éditeur.</li>
</ul>

<h2>4. Santé : à lire avant de t'entraîner</h2>
<ul>
<li>${app()} n'est ni un dispositif médical ni un service de santé. Les programmes, les charges proposées, les calculs de besoins et les réponses du coach sont des indications générales, qui ne remplacent pas l'avis d'un médecin, d'un kinésithérapeute ou d'un diététicien.</li>
<li>Consulte un médecin avant de commencer ou de reprendre une activité physique si tu as un problème de santé, une blessure, un traitement, si tu es enceinte, ou en cas de doute.</li>
<li>Arrête immédiatement l'exercice en cas de douleur, de malaise, d'essoufflement anormal ou de vertige.</li>
<li>La musculation comporte un risque de blessure. Échauffe-toi, maîtrise la technique avant d'augmenter les charges, et fais-toi parer sur les mouvements lourds.</li>
<li>Les objectifs caloriques sont des estimations. Ne suis pas de régime restrictif sans suivi si tu as moins de 18 ans, une maladie, ou un rapport difficile avec la nourriture.</li>
</ul>

<h2>5. Le coach IA</h2>
<ul>
<li>Ses réponses sont générées automatiquement et peuvent contenir des erreurs : charges inadaptées, valeurs nutritionnelles approximatives, ingrédients mal identifiés. Vérifie ce qui compte pour toi, en particulier en cas d'allergie.</li>
<li>Il ne modifie tes programmes ou ne supprime des données qu'après ta confirmation.</li>
<li>N'y écris pas d'informations dont il n'a pas besoin (coordonnées, données d'autres personnes).</li>
</ul>

<h2>6. Ce que tu t'engages à ne pas faire</h2>
<ul>
<li>Tenter d'accéder aux données d'autres comptes, de contourner les limites d'usage ou la sécurité, ou de perturber le service.</li>
<li>Utiliser le service de façon automatisée, ou pour revendre l'accès au coach IA.</li>
<li>Ajouter des photos ou des contenus illicites, ou qui ne sont pas les tiens.</li>
<li>Montrer sur ton profil public (nom, pseudo, bio, photo) un contenu choquant, haineux, violent, à caractère sexuel, harcelant ou trompeur, de la publicité, ou te faire passer pour quelqu'un d'autre.</li>
</ul>

<h2>7. Tes contenus</h2>
<p>Tes séances, notes, mesures et photos t'appartiennent. Tu autorises l'éditeur à les stocker et à les traiter uniquement pour te fournir le service, comme le décrit la <a href="/confidentialite">politique de confidentialité</a>. Tu peux les télécharger ou les supprimer à tout moment.</p>

<h2>8. Signalements</h2>
<p>Tout contenu contraire à ces conditions peut être signalé : un profil public avec le lien « Signaler ce profil » en bas de sa page, sans compte, et une réponse du coach IA avec « Signaler », sur le site comme dans l'app iPhone. Tu peux aussi écrire à ${field('LEGAL_CONTACT')}. Chaque signalement est examiné par un administrateur sous 24 heures : un profil qui ne respecte pas ces conditions est masqué, et le compte qui l'a publié peut être suspendu.</p>

<h2>9. Disponibilité et responsabilité</h2>
<ul>
<li>Le service est fourni en l'état, sans garantie de disponibilité permanente : il peut être interrompu pour maintenance, panne ou cas de force majeure. Une sauvegarde quotidienne est faite, mais garde aussi ta propre sauvegarde (page « Mes données »).</li>
<li>Dans les limites permises par la loi, l'éditeur n'est pas responsable des blessures ou dommages résultant de l'utilisation des programmes, des calculs ou des conseils du coach, ni de la perte de données due à un événement extérieur. Rien dans ces conditions ne limite la responsabilité de l'éditeur pour faute lourde ou dolosive, ni les droits que la loi te garantit.</li>
</ul>

<h2>10. Suspension et fin</h2>
<ul>
<li>Tu peux supprimer ton compte à tout moment (Réglages, « Supprimer mon compte ») : toutes tes données sont effacées.</li>
<li>L'éditeur peut suspendre l'accès au coach IA ou au compte en cas de non-respect de ces conditions, après t'avoir prévenu sauf urgence. En cas d'arrêt du service, tu es prévenu au moins 30 jours avant, pour télécharger tes données.</li>
</ul>

<h2>11. Modifications des conditions</h2>
<p>Ces conditions peuvent évoluer. La date de mise à jour est indiquée en haut de la page ; en cas de changement important, tu en es informé dans l'application et tu restes libre de supprimer ton compte.</p>

<h2>12. Droit applicable et litiges</h2>
<p>Ces conditions sont soumises au droit français. En cas de désaccord, écris d'abord à ${field('LEGAL_CONTACT')} pour trouver une solution amiable. À défaut, les tribunaux français sont compétents, dans le respect des règles qui protègent les consommateurs.</p>
`);
}
