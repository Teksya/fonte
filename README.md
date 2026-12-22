# 🏋️ Fonte

Bienvenue sur le dépôt de **Fonte**, un carnet de musculation qui s'installe sur le téléphone : on y note ses séances série par série, on suit ses charges, son corps et son alimentation, et un coach IA aide à progresser. Du premier entraînement aux années de salle.

> 🔩 Le nom vient des disques en fonte qu'on charge sur la barre. Le logo en est un, vu de face.

| Où ? | Quoi ? |
| --- | --- |
| `/app` | L'application : séance, tableau de bord, historique, nutrition, coach |
| `/app/login`, `/app/register` | Connexion et inscription |
| `/offline.html` | La séance en cours, quand il n'y a plus de réseau |
| `/confidentialite`, `/conditions`, `/mentions-legales` | Les pages légales, publiques |

### 📚 Concept du projet

En salle, on a le téléphone dans une main et une barre dans l'autre. **Fonte** est pensé pour ça : une séance se note en quelques gestes (ou à la voix), le repos se compte tout seul et sonne à la fin, et l'application propose la charge à viser la prochaine fois. Autour de la séance, tout ce qui aide à progresser : les records, les muscles travaillés, le poids, la nutrition, et un coach qui connaît ton historique.

### 🚀 Fonctionnalités

- **La séance** : programmes tout faits ou sur mesure, séries notées au doigt ou à la voix, minuteur de repos avec notification, chrono de séance, charge proposée d'après la dernière fois.
- **Hors ligne** : une séance commencée continue sans réseau, et se synchronise au retour.
- **Le tableau de bord**, personnalisable directement sur la page : corps 3D des muscles travaillés, courbe de 1RM, calendrier, records, exercices qui stagnent, poids.
- **Le suivi du corps** : poids, mensurations, photos de progression privées (avant / après).
- **La nutrition** : besoins calculés depuis le profil et la dernière pesée (calories, protéines, glucides, lipides, eau), journal du jour, et un guide pour tous les niveaux.
- **Le coach IA** (modèle Claude d'Anthropic) : chat qui connaît tout l'historique, bilans de séance et de semaine en blocs visuels, estimation d'un repas décrit en une phrase, plans de repas avec liste de courses. Il est ouvert compte par compte, avec des limites par jour.
- **Les comptes** : inscription avec vérification de l'e-mail, double authentification au choix, sauvegarde complète téléchargeable, suppression du compte et de toutes ses données.
- **L'agenda** : un lien d'abonnement pour voir ses séances dans Google Agenda, Apple Calendrier ou Outlook.

### 🛠️ Sur quoi c'est construit

[Navette](https://github.com/NavetteJS/navette) pour l'interface (des panneaux d'administration en Node.js, rendus côté serveur) : chaque écran est fait avec ses composants natifs, et le code maison est gardé au minimum. Express pour le serveur, SQLite pour la base, [Three.js](https://threejs.org) pour le corps 3D, le SDK d'Anthropic pour le coach.

## 🚀 Lancer l'application en local

Il te faut [Node.js](https://nodejs.org) en version 24 ou plus récente : il exécute le TypeScript directement, sans étape de build.

```bash
npm install
cp .env.example .env
npm run dev
```

Dans `.env`, remplace au minimum `APP_KEY` par une longue chaîne aléatoire, et garde-la secrète. L'application est sur `http://127.0.0.1:3000/app`. Crée ton compte administrateur :

```bash
npx navette make:user --admin
```

En local, les e-mails (vérification de l'adresse, mot de passe oublié) ne partent pas : ils sont écrits dans `storage/mail.log`. Pour remplir l'application avec six semaines de séances d'exemple, dans la base de `.env` :

```bash
node --env-file=.env scripts/seed-demo.ts
```

| Commande | Effet |
| --- | --- |
| `npm install` | Installe les dépendances (à faire une fois, après le clone) |
| `npm run dev` | Lance l'application, et la relance à chaque fichier modifié |
| `npm test` | Lance les tests, sans navigateur, sur une base jetable |
| `npx tsc` | Vérifie les types de tout le projet |
| `npm start` | Lance l'application sans rechargement (c'est ce que fait le serveur) |
| `npx navette` | Liste les commandes de Navette (générateurs, migrations, utilisateurs) |
| `python scripts/make-icons.py` | Redessine les icônes et le logo (disque de fonte) |

> Piège connu : après une modification du TypeScript ou du CSS, un onglet déjà ouvert peut garder l'ancienne version des styles. Recharge la page.

## 📝 Contribution

1. **Clone** le dépôt :
    ```bash
    git clone https://github.com/Teksya/fonte.git
    ```
2. **Crée** une branche pour ta modification :
    ```bash
    git checkout -b <branche>
    ```
3. **Fais** ta modification, puis vérifie les types et les tests avant de commiter :
    ```bash
    npx tsc
    npm test
    git add .
    git commit -m "Décris ta modification en une phrase"
    ```
4. **Pousse** ta branche et **ouvre** une pull request vers `main`.

Quelques règles du projet :

- **Composants Navette d'abord** : avant d'écrire un écran, cherche le composant dans la doc (`npx navette docs search <mots>`). Pas de widget HTML ou JavaScript fait main quand Navette a ce qu'il faut.
- **Une migration par changement de base**, jamais de modification d'une migration déjà lancée.
- **Un test** dans `tests/` pour chaque écran ou règle métier modifié.
- **Pas d'emoji dans l'interface** : des icônes (Heroicons, fournies par Navette).
- **L'application tutoie**, en français, sans point d'exclamation.

> ⚠️ Règle d'or : **ne jamais commiter `.env`**, ni la base de données, ni les photos des utilisateurs. `.env` contient `APP_KEY`, la clé de l'API Claude et la clé privée des notifications.

## 📦 Mise en ligne

L'application est un seul processus Node.js, qui écoute par défaut sur `127.0.0.1` : il faut un reverse proxy devant (Caddy ou nginx), qui gère le HTTPS et le nom de domaine. Sans HTTPS, pas d'installation sur le téléphone ni de notifications.

```bash
npm ci
NODE_ENV=production npm start
```

Les migrations se lancent toutes seules au démarrage. Il n'y a pas de build : Node 24 exécute le TypeScript directement, donc pas de `ts-node`, et pas de `node src/server.ts` sans `--env-file` (c'est `npm start` qui le passe).

### 🦖 Sur un panneau Pterodactyl ou Pelican

Prends une image Node.js **24** (par exemple `ghcr.io/parkervcp/yolks:nodejs_24`), et remplace la commande de démarrage de l'egg par :

```bash
if [[ -d .git ]] && [[ {{AUTO_UPDATE}} == "1" ]]; then git pull; fi; /usr/local/bin/npm ci --omit=dev; NODE_ENV=production /usr/local/bin/npm start
```

Dans le `.env` du serveur (il n'est pas dans Git : crée-le à la main dans `/home/container`), mets `HOST=0.0.0.0` et laisse `PORT` vide : l'application prend alors le port attribué par le panneau (`SERVER_PORT`). `TRUST_PROXY=1` si un reverse proxy fait le HTTPS devant.

Les variables de `.env` :

| Variable | Rôle |
| --- | --- |
| `APP_NAME`, `APP_URL` | Le nom affiché, et l'adresse publique en `https://` (liens des e-mails, agenda) |
| `APP_KEY` | Clé secrète des sessions et des liens signés : longue, aléatoire, jamais partagée |
| `HOST`, `PORT`, `TRUST_PROXY` | L'adresse d'écoute (`127.0.0.1`, ou `0.0.0.0` dans un conteneur), le port (vide : celui du panneau, `SERVER_PORT`), et `1` derrière le reverse proxy (cookies sécurisés, vraie adresse des visiteurs) |
| `DB_CONNECTION`, `DB_DATABASE` | La base SQLite |
| `SMTP_URL`, `MAIL_FROM` | L'envoi réel des e-mails ; vide, ils sont écrits dans `MAIL_LOG` |
| `COACH_API_KEY`, `COACH_MODEL` | La clé de l'API Claude (sans elle, pas de coach) et le modèle (`claude-opus-5-5` par défaut) |
| `AI_USER_DAILY_*`, `AI_DAILY_TOKENS_TOTAL` | Les limites d'usage de l'IA, par compte et pour toute l'application |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Les notifications de fin de repos (Web Push) |
| `BACKUP_DIR`, `BACKUP_KEEP_DAYS` | La copie quotidienne de la base, et combien de jours la garder |
| `LEGAL_*`, `HOST_*`, `MAIL_PROVIDER`, `MAIL_LOCATION` | L'éditeur, l'hébergeur et l'envoi des e-mails, affichés sur les pages légales |
| `MIN_AGE` | L'âge minimum pour s'inscrire (15 par défaut) |

### 🔧 Une fois en ligne

1. **Les e-mails** : renseigner `SMTP_URL` et `MAIL_FROM`, puis tester une inscription.
2. **Les sauvegardes** : la copie quotidienne est sur le même disque que la base. Copie `database/backups/` ailleurs, régulièrement.
3. **Le coach IA** : un nouveau compte n'y a pas accès. Il le demande depuis Réglages ; l'administrateur reçoit une notification et l'ouvre dans « Comptes », colonne « Coach IA ».
4. **Les comptes** : l'administrateur gère tout depuis Réglages › « Comptes », sans e-mail ni réglage dans `.env`. Il y crée un compte avec son mot de passe, change un mot de passe, confirme une adresse quand l'e-mail n'arrive pas, retire une double authentification perdue, suspend, réactive ou supprime un compte.
5. **Les signalements** : un profil public se signale depuis sa page, une réponse du coach depuis le chat (site et iPhone). L'administrateur reçoit une notification et le traite dans « Signalements » (masquer le profil, ou marquer comme traité) : les conditions d'utilisation promettent une réponse sous 24 heures.
6. **Les pages légales** : relire `/mentions-legales`, `/confidentialite` et `/conditions` après chaque changement d'hébergeur, de service d'e-mails ou de fonctionnalité qui touche aux données.

## 🗂️ Structure du projet

```text
.
├── src/
│   ├── server.ts                 Point d'entrée : migrations, Express, routes publiques, tâches planifiées
│   ├── panels/app.ts             Le panneau Navette /app : connexion, couleurs, logo, notifications
│   ├── app/                      Découvert automatiquement par le panneau
│   │   ├── pages/                Séance, Tableau de bord, Coach, Nutrition, Guide, Réglages, Mes données…
│   │   ├── resources/            Historique, Programmes, Exercices, Poids & mensurations, Comptes
│   │   ├── widgets/              Corps 3D, courbe de 1RM, calendrier, records, chiffres du jour…
│   │   ├── relations/            Les séries d'une séance de l'historique
│   │   ├── blocks.ts, editable.ts  Les blocs du tableau de bord et leur mode édition
│   │   └── programAction.ts      Le choix d'un programme tout fait
│   ├── schemas/components/       Composants maison, quand Navette n'a rien : chat du coach, saisie vocale…
│   ├── migrations/               Les migrations, lancées dans l'ordre au démarrage
│   ├── models/                   Les modèles Objection (utilisateur, exercices, séances…)
│   ├── session.ts                La séance en cours : démarrer, noter une série, terminer
│   ├── stats.ts, gym.ts          Statistiques, 1RM estimé, formats
│   ├── programs.ts               Les programmes tout faits
│   ├── coach.ts, review.ts       Le coach IA, ses bilans structurés
│   ├── nutrition.ts, nutritionAi.ts, protein.ts  Besoins, journal, estimations et plans de repas
│   ├── quota.ts, aiAccess.ts     Limites d'usage de l'IA, demandes d'accès
│   ├── auth.ts, register.ts      Pages de connexion et d'inscription (panneau photo, consentements)
│   ├── legal.ts                  Mentions légales, confidentialité, conditions d'utilisation
│   ├── erase.ts, backup.ts       Suppression d'un compte, sauvegardes et restauration
│   ├── context.ts, database.ts   L'utilisateur de la requête, et les tables qui lui appartiennent
│   └── …                         Agenda, notifications, photos, e-mails, réglages, import d'historique
├── public/
│   ├── app.js, sw.js, offline.*  Application installable, service worker, séance hors ligne
│   ├── css/mobile.css            Les retouches de style par-dessus Navette
│   ├── js/muscle-map.js          Le corps 3D (Three.js)
│   ├── models/                   Le modèle 3D du corps (CC BY-SA 4.0)
│   ├── icons/                    Icônes de l'application et logo
│   └── images/auth/              Photos des pages de connexion (Pexels)
├── tests/                        Les tests (node:test), sans navigateur, une base jetable par fichier
├── scripts/                      Icônes, données de démonstration
├── database/                     La base SQLite et ses copies (jamais commitées)
├── storage/                      Photos des utilisateurs, e-mails en local (jamais commités)
├── AGENTS.md                     Consignes pour les agents de code (commandes, conventions, doc Navette)
└── .env.example                  Toutes les variables, à copier dans .env
```

Quelques repères pour débuter :

- Toutes les données personnelles passent par `mine()` et `own()` (`src/database.ts`) : chaque requête est filtrée sur l'utilisateur connecté. Une nouvelle table personnelle doit avoir une colonne `user_id` et être ajoutée à `OWNED_TABLES` et à `USER_TABLES` (`src/erase.ts`) ; un test vérifie qu'aucune n'est oubliée à la suppression d'un compte.
- Les calculs (besoins, 1RM, durées, volume) sont faits par le code. L'IA écrit des conseils, des plans et des estimations, jamais les chiffres de référence.
- Les photos des pages de connexion se changent dans `public/images/auth/` et la liste `AUTH_PHOTOS` de `src/auth.ts`, avec leur auteur : il apparaît dans le crédit et les mentions légales.

## 📄 Licences et crédits

- Modèle 3D du corps : Z-Anatomy / BodyParts3D, adapté par Gymmetry, sous licence CC BY-SA 4.0.
- Photos et descriptions d'exercices : [free-exercise-db](https://github.com/yuhonas/free-exercise-db), dans le domaine public.
- Photos des pages de connexion : [Pexels](https://www.pexels.com), licence Pexels ; les auteurs sont cités sur chaque photo et dans les mentions légales.
