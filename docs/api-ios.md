# API de l'app iPhone

Ce que le site offre à l'app iPhone (dépôt `fonte-ios`) : la connexion du téléphone au compte, la synchro des données, les fonctions IA (coach, estimation de repas, plans de repas, bilans) et les pages du compte (profil public, réglages, suppression du compte, mes données). Le code est dans `src/ios.ts` (routes), `src/iosAccount.ts` (routes du compte), `src/sync.ts` (synchro), `src/tokens.ts` (jetons) et la migration `0026_add_ios_api.ts`. Les tests : `tests/IosApi.test.ts`, `tests/Sync.test.ts`.

## Généralités

- Toutes les routes JSON sont sous `/api/ios`. Les requêtes avec un corps envoient `Content-Type: application/json` (25 Mo au plus ; 70 Mo pour [`POST /data/import`](#post-apiiosdataimport)).
- **Dates et heures** : ISO 8601 en UTC, à la seconde, avec `Z` : `"2026-12-15T18:04:05Z"`. Le serveur accepte aussi ce qu'envoie l'encodeur de `SyncService` (`"2026-12-15T18:04:05.123"`, sans fuseau : lu comme UTC), avec ou sans millisecondes, avec `Z` ou un décalage (`+01:00`).
- **Jours** : `"AAAA-MM-JJ"` (le jour local de la mesure ou du repas).
- **Noms des clés** : `snake_case` pour la synchro (les DTO de `SyncService`, `convertToSnakeCase` / `convertFromSnakeCase`), `camelCase` pour les autres routes. Un décodeur `convertFromSnakeCase` lit les deux (une clé sans `_` ne change pas).
- **Uuid** : renvoyés en minuscules ; le serveur accepte majuscules et minuscules (`UUID.uuidString` est en majuscules).
- **Erreurs** : un statut HTTP et un corps `{ "error": "Message en français, à montrer tel quel." }`.

| Statut | Quand |
| --- | --- |
| 400 | JSON illisible (`"JSON illisible."`), ou `DELETE /token` sans jeton |
| 401 | Pas de jeton valable (ni de session) : `{ "error": "Non connecté" }`. Le téléphone oublie son jeton et propose de se reconnecter. |
| 403 | Requête avec le cookie sans `X-Muscu: 1` (`"Requête refusée"`) ; fonction IA fermée, désactivée ou non configurée (voir [Fonctions IA](#fonctions-ia)) ; adresse e-mail pas confirmée (`/ios/connexion`) |
| 404 | Adresse inconnue (`"Adresse inconnue."`), séance ou action introuvable |
| 409 | Plan de repas déjà en préparation ; suppression du compte du seul administrateur |
| 413 | Corps de plus de 25 Mo, 70 Mo pour un import (`"Envoi trop gros."`) |
| 422 | Donnée manquante ou invalide (`"Message vide."`, `"Décris ce que tu as mangé."`…) |
| 429 | Limite IA du jour atteinte (message de la limite), ou trop de requêtes à l'API Claude |
| 500 | Erreur du serveur |
| 502 | L'API Claude a répondu par une erreur (`"Erreur de l'API Claude (529). Réessaie."`) |

## Connexion du téléphone

### `GET /ios/connexion`

Ouvert par l'app dans `ASWebAuthenticationSession` (schéma de retour `fonte`, session partagée avec Safari).

- Pas connecté sur le site : `302` vers la page de connexion (`/app/login`). Un cookie de 15 minutes (`fonte_ios_connexion`) se souvient de la demande : une fois connecté (avec la double authentification s'il y en a une), le site renvoie le navigateur sur `/ios/connexion`.
- Connecté : un jeton est créé (32 octets aléatoires en base64url, 43 caractères ; le serveur n'en garde que le SHA-256, nommé « iPhone »), puis `302` vers :

  ```text
  fonte://connexion?token=Q2x8nT0d9V5mXb1yA7kR3pLqW6sJ4eHfZcGvNuDiYoM
  ```

- Adresse e-mail pas encore confirmée : `403`, une petite page en français (« Confirme d'abord ton adresse »), pas de jeton.

Chaque visite crée un nouveau jeton ; les anciens restent valables jusqu'à leur retrait.

### Authentification des requêtes

```http
Authorization: Bearer Q2x8nT0d9V5mXb1yA7kR3pLqW6sJ4eHfZcGvNuDiYoM
```

- Sur `/api/...` seulement. La requête agit pour le compte du jeton. Un jeton inconnu ou retiré donne `401`, même si la requête porte aussi un cookie de session.
- Les requêtes avec jeton n'ont pas besoin de l'en-tête `X-Muscu: 1` (un navigateur n'ajoute jamais un jeton tout seul). Les requêtes avec le cookie de session (le site, la page hors ligne) le gardent pour tout ce qui n'est pas `GET`, avec un corps JSON.
- Le jeton marche aussi sur les routes `/api/...` du site (`/api/session`, `/api/export/...`).

### `DELETE /api/ios/token`

Retire le jeton de la requête (déconnexion du téléphone). Pas de corps.

```json
{ "ok": true }
```

`400` `{ "error": "Cette requête n'utilise pas de jeton." }` pour une requête faite avec le cookie.

## Synchro

### `POST /api/ios/sync`

Une seule requête : le téléphone envoie ce qui a changé chez lui depuis son dernier envoi et son curseur ; le serveur applique, puis répond avec tout ce qui a changé sur le site depuis ce curseur, et un nouveau curseur.

**Requête** (les DTO de `SyncService`, toutes les listes facultatives) :

```json
{
  "since": "r1532",
  "exercises": [
    {
      "uuid": "3F2504E0-4F89-41D3-9A0C-0305E82C3301",
      "name": "Curl incliné",
      "muscle": "biceps",
      "equipment": "halteres",
      "kind": "weight",
      "level": "debutant",
      "rest_seconds": 90,
      "rep_min": 8,
      "rep_max": 12,
      "increment_kg": 1,
      "notes": null,
      "howto": "Banc à 45°, coudes fixes.",
      "image_key": null,
      "is_archived": false,
      "updated_at": "2026-12-14T17:20:31.512"
    }
  ],
  "routines": [
    {
      "uuid": "9B1DEB4D-3B7D-4BAD-9BDD-2B0D7B3DCB6D",
      "name": "Bras",
      "notes": null,
      "sort": 2,
      "is_archived": false,
      "updated_at": "2026-12-14T17:21:02.004",
      "items": [
        { "exercise_uuid": "3F2504E0-4F89-41D3-9A0C-0305E82C3301", "sort": 0, "sets": 3, "rep_min": 8, "rep_max": 12, "rest_seconds": 90, "superset": null }
      ]
    }
  ],
  "workouts": [
    {
      "uuid": "1B4E28BA-2FA1-41D2-883F-0016D3CCA427",
      "routine_uuid": "9B1DEB4D-3B7D-4BAD-9BDD-2B0D7B3DCB6D",
      "name": "Bras",
      "started_at": "2026-12-14T17:30:00.000",
      "ended_at": "2026-12-14T18:25:10.000",
      "notes": "Bonne séance",
      "updated_at": "2026-12-14T18:25:10.000",
      "entries": [
        {
          "exercise_uuid": "3F2504E0-4F89-41D3-9A0C-0305E82C3301",
          "position": 0,
          "target_sets": 3,
          "rep_min": 8,
          "rep_max": 12,
          "rest_seconds": 90,
          "superset": null,
          "sets": [
            { "uuid": "6FA459EA-EE8A-4CA4-894E-DB77E160355E", "position": 0, "weight": 10, "reps": 12, "rpe": null, "heart_rate": null, "type": "warmup", "done_at": "2026-12-14T17:32:00.000" },
            { "uuid": "16FD2706-8BAF-433B-82EB-8C7FADA847DA", "position": 1, "weight": 14, "reps": 10, "rpe": 8, "heart_rate": 121, "type": "normal", "done_at": "2026-12-14T17:36:40.000" }
          ]
        }
      ]
    }
  ],
  "body_metrics": [
    { "uuid": "C56A4180-65AA-42EC-A945-5FD21DEC0538", "date": "2026-12-14", "weight_kg": 80.4, "waist_cm": null, "body_fat": null, "notes": null, "measurements": { "neck_cm": null, "shoulders_cm": null, "chest_cm": 104, "arm_cm": 38.5, "forearm_cm": null, "hips_cm": null, "thigh_cm": null, "calf_cm": null }, "updated_at": "2026-12-14T07:02:00.000" }
  ],
  "food_entries": [
    { "uuid": "7C9E6679-7425-40DE-944B-E07FC1F90AE7", "date": "2026-12-14", "meal": "diner", "label": "Riz blanc, cuit, 200 g", "kcal": 260, "protein": 5.4, "carbs": 56, "fat": 0.6, "created_at": "2026-12-14T19:10:00.000", "updated_at": "2026-12-14T19:10:00.000" }
  ],
  "my_foods": [
    { "uuid": "A8098C1A-F86E-11DA-BD1A-00112444BE1E", "name": "Whey vanille", "kcal": 380, "protein": 78, "carbs": 6, "fat": 5, "updated_at": "2026-12-01T09:00:00.000" }
  ],
  "deleted": [
    { "kind": "food_entry", "uuid": "e02fd0e4-00fd-090a-ca30-0d00a0038ba0" }
  ]
}
```

- `since` : le `cursor` de la réponse précédente, `null` (ou absent) à la première synchro.
- `cursor` (s'il est envoyé) est ignoré.
- `kind` de `deleted` : `exercise`, `routine`, `workout`, `body_metric`, `food_entry`, `my_food`. Pour `my_food`, `uuid` est l'uuid de la référence `mine:<uuid>`.
- `type` d'une série : `normal`, `warmup`, `drop`, `failure`. `position` d'une série : son rang dans l'exercice (0, 1, 2…). Seules les séries faites sont envoyées.
- `meal` : `petit_dejeuner`, `dejeuner`, `collation`, `diner` ou `null`.
- `measurements` d'une mesure : les mensurations en cm (cou, épaules, poitrine, bras contracté, avant-bras, hanches, cuisse, mollet), `null` pour celles qui ne sont pas prises ; le tour de taille reste `waist_cm`. Une mesure envoyée sans `measurements` (ancienne version de l'app) garde les mensurations du site.
- Seules les séances terminées sont envoyées (`ended_at` présent ; absent, la séance est enregistrée avec `ended_at = started_at`).

**Réponse** `200` :

```json
{
  "cursor": "r1561",
  "exercises": [
    {
      "uuid": "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
      "name": "Curl incliné",
      "muscle": "biceps",
      "equipment": "halteres",
      "kind": "weight",
      "level": "debutant",
      "rest_seconds": 90,
      "rep_min": 8,
      "rep_max": 12,
      "increment_kg": 1,
      "notes": null,
      "howto": "Banc à 45°, coudes fixes.",
      "image_key": null,
      "is_archived": false,
      "updated_at": "2026-12-14T17:20:31Z"
    }
  ],
  "routines": [
    {
      "uuid": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      "name": "Bras",
      "notes": null,
      "sort": 2,
      "is_archived": false,
      "updated_at": "2026-12-14T17:21:02Z",
      "items": [
        { "exercise_uuid": "3f2504e0-4f89-41d3-9a0c-0305e82c3301", "sort": 0, "sets": 3, "rep_min": 8, "rep_max": 12, "rest_seconds": 90, "superset": null }
      ]
    }
  ],
  "workouts": [
    {
      "uuid": "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
      "routine_uuid": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      "name": "Bras",
      "started_at": "2026-12-14T17:30:00Z",
      "ended_at": "2026-12-14T18:25:10Z",
      "notes": "Bonne séance",
      "updated_at": "2026-12-14T18:25:10Z",
      "entries": [
        {
          "exercise_uuid": "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
          "position": 0,
          "target_sets": 3,
          "rep_min": 8,
          "rep_max": 12,
          "rest_seconds": 90,
          "superset": null,
          "sets": [
            { "uuid": "6fa459ea-ee8a-4ca4-894e-db77e160355e", "position": 0, "weight": 10, "reps": 12, "rpe": null, "heart_rate": null, "type": "warmup", "done_at": "2026-12-14T17:32:00Z" },
            { "uuid": "16fd2706-8baf-433b-82eb-8c7fada847da", "position": 1, "weight": 14, "reps": 10, "rpe": 8, "heart_rate": 121, "type": "normal", "done_at": "2026-12-14T17:36:40Z" }
          ]
        }
      ]
    }
  ],
  "body_metrics": [
    { "uuid": "c56a4180-65aa-42ec-a945-5fd21dec0538", "date": "2026-12-14", "weight_kg": 80.4, "waist_cm": null, "body_fat": null, "notes": null, "measurements": { "neck_cm": null, "shoulders_cm": null, "chest_cm": 104, "arm_cm": 38.5, "forearm_cm": null, "hips_cm": null, "thigh_cm": null, "calf_cm": null }, "updated_at": "2026-12-14T07:02:00Z" }
  ],
  "food_entries": [
    { "uuid": "7c9e6679-7425-40de-944b-e07fc1f90ae7", "date": "2026-12-14", "meal": "diner", "label": "Riz blanc, cuit, 200 g", "kcal": 260, "protein": 5.4, "carbs": 56, "fat": 0.6, "created_at": "2026-12-14T19:10:00Z", "updated_at": "2026-12-14T19:10:00Z" }
  ],
  "my_foods": [
    { "uuid": "a8098c1a-f86e-11da-bd1a-00112444be1e", "name": "Whey vanille", "kcal": 380, "protein": 78, "carbs": 6, "fat": 5, "updated_at": "2026-12-01T09:00:00Z" }
  ],
  "deleted": [
    { "kind": "workout", "uuid": "0a3f9b5e-27c4-4d7e-b2a1-5e8c0f6d3a91" }
  ],
  "rejected": []
}
```

- Les clés qui ne sont pas dans `SyncBatch` (`rejected`, `reset`) sont ignorées par le décodeur actuel.
- `rejected` : ce que le serveur a laissé de côté, pour le diagnostic : `[{ "kind": "routine", "uuid": "…", "reason": "exercice inconnu" }]`. La ligne reste telle quelle des deux côtés.
- Les champs facultatifs sans valeur sont `null`. Les entiers (`rest_seconds`, `rep_min`, `rep_max`, `sort`, `sets`, `position`, `target_sets`, `reps`) sont toujours des entiers JSON ; `is_archived` un booléen.

**Curseur inconnu** : si `since` n'est pas un curseur de ce serveur (un ancien serveur, une base restaurée), rien n'est appliqué et la réponse est :

```json
{ "cursor": null, "reset": true, "exercises": [], "routines": [], "workouts": [], "body_metrics": [], "food_entries": [], "my_foods": [], "deleted": [], "rejected": [] }
```

Le téléphone doit alors oublier son curseur **et** sa date de dernier envoi (`sync.cursor`, `sync.lastPush`), puis refaire une synchro tout de suite : il envoie tout, le serveur fusionne (voir plus bas) et renvoie tout. Le code actuel de `SyncService` ignore `reset` : à ajouter.

#### Règles

- **Correspondance par uuid** (sans tenir compte de la casse).
- **La modification la plus récente gagne** : une ligne envoyée remplace celle du site si son `updated_at` est plus récent (un `updated_at` absent ou dans le futur vaut « maintenant »). Sinon le site garde la sienne et la renvoie dans la réponse, même si elle n'a pas changé depuis le curseur.
- **La réponse contient tout ce qui a changé sur le site depuis `since`**, y compris les lignes que le téléphone vient d'envoyer, telles que le serveur les a gardées (valeurs arrondies, uuid du site pour un exercice fusionné). Le téléphone les applique comme le reste ; `updated_at` y est à la seconde, donc jamais plus récent que ce qu'il a envoyé.
- **Fusion par nom** (à chaque synchro) : un exercice ou une séance type dont l'uuid est inconnu du site et dont le nom (sans la casse) est celui d'une ligne du site est fusionné avec elle. Le site garde **son** uuid et renvoie la ligne : le téléphone la retrouve par le nom et prend cet uuid (c'est ce que fait déjà `SyncMapper.apply`). Les séances types et séances envoyées dans la même requête qui visent l'ancien uuid sont rattachées à la ligne du site.
- **Première synchro** (`since` à `null`) : en plus, une séance terminée qui commence à la même seconde, une mesure du même jour, une ligne du journal du même jour avec le même libellé, les mêmes calories et le même repas, un aliment perso du même nom sont considérés comme la même ligne : le site prend l'uuid du téléphone et l'ancien uuid du site part dans `deleted` (pour un autre appareil qui le connaîtrait).
- **Une ligne fusionnée garde la version du site** (le site est la référence), quelle que soit la date : le téléphone reçoit la version du site et la prend.
- **Exercice inconnu** : une séance type ou une séance qui vise un exercice que le site ne connaît pas (ni dans la requête, ni déjà sur le site) n'est pas appliquée du tout (`rejected`), pour ne rien perdre à moitié.
- **Suppressions envoyées** : la ligne est supprimée sur le site. Un exercice qui a des séries dans l'historique du site est archivé à la place (`is_archived: true`, renvoyé au téléphone). Une séance type supprimée garde ses séances dans l'historique (sans lien). Une séance en cours sur le site n'est jamais supprimée ni modifiée.
- **Suppressions reçues** (`deleted`) : les lignes supprimées sur le site depuis `since`, quelle que soit la façon (pages, coach, suppression du compte…), et les **séances archivées** sur le site (« Repartir de zéro », coach) : elles sortent des statistiques, donc du téléphone. Restaurées sur le site, elles reviennent dans `workouts`. Un uuid présent dans `deleted` n'est jamais aussi dans une liste de lignes.
- **Séance en cours sur le site** : pas envoyée tant qu'elle n'est pas terminée.
- **Ce qui reste sur le site** : la photo d'une mesure, l'origine d'une ligne du journal (`food_ref`, quantité), la portion habituelle d'un aliment perso, les notes d'une ligne de séance type, le bilan IA d'une séance : une modification venue du téléphone ne les efface pas.
- **Ce qui reste sur le téléphone** : l'eau, les réglages, les recettes, la fréquence cardiaque moyenne et les calories d'une séance.
- Une ligne modifiée sur le site, par n'importe quel chemin, change de révision (déclencheurs SQLite) : la modification d'une série ou d'une ligne de séance type compte comme une modification de sa séance ou de sa séance type.

## Fonctions IA

Mêmes portes que sur le site, dans cet ordre :

| Cas | Statut | `error` |
| --- | --- | --- |
| IA pas ouverte pour le compte | 403 | `Le coach IA n'est pas encore ouvert pour ton compte. Demande l'accès dans Réglages.` |
| Fonctions IA désactivées dans les réglages | 403 | `Les fonctions IA sont désactivées dans tes réglages.` |
| Pas de clé API sur le serveur | 403 | `Le coach IA n'est pas configuré sur le serveur.` |
| Limite du jour atteinte (`src/quota.ts`) | 429 | le message de la limite, par exemple `Tu as utilisé tes 20 messages au coach aujourd'hui. Il revient demain.` |
| Trop de requêtes à l'API Claude | 429 | `Trop de requêtes : réessaie dans une minute.` |

Les lectures (`GET`) ne passent pas par ces portes : elles renvoient ce qui est enregistré. `POST /coach/reset` et les cartes du coach demandent seulement les deux premières (comme la page Coach du site).

Les appels qui font travailler l'IA prennent du temps : jusqu'à une minute pour le coach. Prévoir un délai de 120 s.

### `GET /api/ios/ai`

```json
{
  "allowed": true,
  "enabled": true,
  "available": true,
  "requested": false,
  "requestedAt": null,
  "model": "Claude Opus 5.5",
  "unlimited": false,
  "usage": {
    "chat": { "used": 3, "limit": 20 },
    "review": { "used": 0, "limit": 3 },
    "weekly": { "used": 1, "limit": 1 },
    "nutrition": { "used": 2, "limit": 10 }
  }
}
```

- `allowed` : un administrateur a ouvert l'IA au compte (toujours vrai pour un administrateur). `enabled` : l'interrupteur « Activer les fonctions IA » de Réglages. `available` : les deux, plus la clé API sur le serveur ; c'est ce qui décide d'afficher les fonctions IA.
- `requested` / `requestedAt` : l'accès a été demandé et attend un administrateur.
- `usage` : ce qui a été utilisé aujourd'hui (jour de Paris) ; `weekly` compte les 7 derniers jours. `limit` est `null` pour un administrateur (`unlimited: true`).

### `PUT /api/ios/ai`

Corps `{ "enabled": false }` (booléen, sinon `422`). Réponse : comme `GET /api/ios/ai`.

### `POST /api/ios/ai/request`

Demande l'accès à l'IA (les administrateurs sont prévenus, comme depuis Réglages). Pas de corps (ou `{}`). Réponse : comme `GET /api/ios/ai`, plus `"sent": true` si la demande vient d'être envoyée (`false` si l'accès est déjà là ou déjà demandé).

### Coach

#### `GET /api/ios/coach`

```json
{
  "enabled": true,
  "model": "Claude Opus 5.5",
  "messages": [
    { "id": 41, "role": "user", "text": "Archive mes anciennes séances types", "createdAt": "2026-12-14T08:00:00Z", "actions": [], "did": [], "reported": false },
    {
      "id": 42,
      "role": "assistant",
      "text": "**Je prépare l'archivage de Push et Pull.**\n\n- Rien n'est fait tant que tu n'as pas confirmé.",
      "createdAt": "2026-12-14T08:00:00Z",
      "actions": [
        {
          "id": 7,
          "label": "Archivage (réversible)",
          "summary": "Archiver des séances types : Push, Pull.",
          "status": "pending",
          "result": null,
          "danger": false,
          "added": false,
          "confirmLabel": "Confirmer"
        }
      ],
      "did": ["Confirmation demandée"],
      "reported": false
    }
  ],
  "profile": "niveau : intermédiaire\nobjectif : force",
  "profileItems": [
    { "key": "niveau", "value": "intermédiaire" },
    { "key": "objectif", "value": "force" }
  ],
  "suggestions": ["Analyse ma progression du mois", "Crée-moi un programme", "Un exercice stagne, je fais quoi ?", "Mon volume par muscle est-il équilibré ?", "Prépare ma séance de demain"],
  "firstAsk": null
}
```

- `enabled` : comme `available` de `/ai`. Les messages sont renvoyés même quand il est faux.
- `text` : du Markdown pour le coach (gras, puces, titres `###`), du texte brut pour l'utilisateur.
- `did` : ce que le coach a fait pendant sa réponse (les pastilles au-dessus de son message sur le site).
- `actions` : les cartes « Confirmer / Annuler » sous le message. `status` : `pending`, `done` ou `cancelled`. `label` : le titre de la carte (`Archivage (réversible)`, `Suppression définitive`, `Ajout à l'historique`). `danger` : suppression définitive, bouton rouge `confirmLabel` = `Supprimer` ; sinon `Confirmer`. `added` : ajout d'une séance à l'historique. `result` : le texte affiché une fois la carte traitée (`"2 séance(s) type archivée(s)."`, `"Annulé."`).
- `reported` : la réponse a été signalée par le compte et le signalement n'est pas encore traité (voir `POST /api/ios/coach/messages/:id/report`). Toujours `false` pour un message de l'utilisateur.
- `profile` : « Ce qu'il sait de toi », une ligne `clé : valeur` par information, `null` s'il ne sait rien. `profileItems` : la même chose en liste.
- `suggestions` : les idées de questions du site.
- `firstAsk` : le message préparé à la fin de l'inscription sur le site, à envoyer tout de suite comme un message tapé (`POST /api/ios/coach`). Il n'est donné qu'une fois.

#### `POST /api/ios/coach`

Corps `{ "message": "Mon développé couché stagne, je fais quoi ?" }` (4 000 caractères au plus, vide : `422` `"Message vide."`). Réponse : **les deux nouveaux messages** (la question, puis la réponse avec ses cartes), dans le même format que `GET` :

```json
{
  "messages": [
    { "id": 43, "role": "user", "text": "Mon développé couché stagne, je fais quoi ?", "createdAt": "2026-12-14T08:05:00Z", "actions": [], "did": [], "reported": false },
    { "id": 44, "role": "assistant", "text": "**Passe 3 semaines en 5 × 5 à 77,5 kg.**\n\n- …", "createdAt": "2026-12-14T08:05:00Z", "actions": [], "did": ["Historique lu : Développé couché"], "reported": false }
  ]
}
```

Le coach peut modifier des données (créer une séance type, un exercice, changer la séance en cours…) : lancer une synchro après sa réponse. Erreurs : portes IA, `502` pour l'API Claude, `500` `"Le coach n'a pas pu répondre. Réessaie."`.

#### `POST /api/ios/coach/reset`

Efface la conversation (le profil et les données restent). Réponse `{ "ok": true }`.

#### `POST /api/ios/coach/actions/:id/confirm` et `/cancel`

Pas de corps. Réponse :

```json
{
  "ok": true,
  "status": "done",
  "message": "2 séance(s) type archivée(s).",
  "action": { "id": 7, "label": "Archivage (réversible)", "summary": "Archiver des séances types : Push, Pull.", "status": "done", "result": "2 séance(s) type archivée(s).", "danger": false, "added": false, "confirmLabel": "Confirmer" }
}
```

- `ok` : la carte est dans l'état demandé (`done` pour confirmer, `cancelled` pour annuler). Une carte déjà traitée renvoie son état actuel (`ok: false` si ce n'est pas celui demandé).
- Action inconnue : `404` `"Action introuvable."`. Échec : `500` `{ "error": "Échec : rien n'a été modifié.", "ok": false, "status": "error", "message": "Échec : rien n'a été modifié." }`.
- Une carte confirmée change des données du site (archivage, suppression, séance ajoutée) : lancer une synchro ensuite.

#### `POST /api/ios/coach/messages/:id/report`

Signale une réponse du coach aux administrateurs (règles d'Apple sur les contenus générés : chaque réponse de l'IA doit pouvoir être signalée). Ouvert à tous les comptes, sans les portes IA : même avec l'IA désactivée depuis, une ancienne réponse se signale. Corps, tout facultatif :

```json
{ "reason": "dangereux", "text": "Il me conseille 10 séries de 50 au squat." }
```

- `reason` : `choquant` (contenu choquant), `dangereux` (conseil dangereux ou faux) ou `autre` ; absent : `autre`. Autre valeur : `422` `"Motif inconnu : choquant, dangereux, autre."`.
- `text` : les précisions de l'utilisateur, coupées à 500 caractères ; `null` ou absent si rien. Pas un texte : `422`.

Réponse :

```json
{ "ok": true }
```

- Seulement une réponse du coach (`role` `assistant`) de ce compte : un message de l'utilisateur, d'un autre compte ou inconnu donne `404` `"Message introuvable."`.
- Une copie de la réponse est gardée avec le signalement : il reste lisible si la conversation est effacée ensuite.
- Signaler à nouveau la même réponse tant que le premier signalement n'est pas traité ne crée rien de plus, et renvoie aussi `{ "ok": true }`. Le message passe à `"reported": true` dans `GET /api/ios/coach`.
- Les administrateurs sont prévenus (cloche du site) et traitent le signalement sur la page Signalements, sous 24 heures (conditions d'utilisation).

Dans l'app : un bouton « Signaler » sous chaque réponse du coach (menu contextuel ou bouton discret), qui demande le motif et des précisions facultatives, puis affiche « Signalée ».

Un profil public se signale depuis sa page (`/u/<pseudo>`, lien « Signaler ce profil » en bas), sans compte : rien à faire dans l'API.

### Nutrition

#### `POST /api/ios/nutrition/estimate`

Corps `{ "text": "une assiette de pâtes bolognaise et un yaourt" }` (600 caractères au plus ; vide : `422` `"Décris ce que tu as mangé."`). Rien n'est noté sur le site : le téléphone note les lignes dans son journal, elles partent avec la synchro.

Ou une photo du repas : `{ "image": "<JPEG en base64>", "imageType": "image/jpeg", "text": "sans la sauce" }`. `imageType` : `image/jpeg` (par défaut), `image/png` ou `image/webp` ; 5 Mo au plus une fois décodée (sinon `413` `"Photo trop lourde (5 Mo au plus)."`), base64 invalide : `422` `"Photo illisible."`. `text` est alors une précision facultative, qui prime sur la photo. Côté IA : seulement ce qui est visible, portions jugées sur les repères de la photo (assiette, couverts, verre), matières grasses de cuisson et sauces ajoutées à part ; les chiffres viennent toujours de la table. Photo sans nourriture ou trop floue : `422` avec la raison donnée par l'IA. Envoyer une photo d'au plus 1 600 px de côté : plus grand n'aide pas l'IA.

```json
{
  "label": "Pâtes bolognaise et yaourt",
  "items": [
    { "label": "Pâtes alimentaires, cuites", "food": "assiette de pâtes", "grams": 250, "kcal": 395, "protein": 13.8, "carbs": 77.5, "fat": 2.3, "foodRef": "ciqual:9811", "source": "ciqual", "logLabel": "Pâtes alimentaires, cuites, 250 g" },
    { "label": "Sauce bolognaise", "food": "bolognaise", "grams": 100, "kcal": 110, "protein": 6.1, "carbs": 5.2, "fat": 7, "foodRef": "ciqual:25469", "source": "ciqual", "logLabel": "Sauce bolognaise, 100 g" },
    { "label": "Whey vanille", "food": "un shaker", "grams": 30, "kcal": 114, "protein": 23.4, "carbs": 1.8, "fat": 1.5, "foodRef": "mine:A8098C1A-F86E-11DA-BD1A-00112444BE1E", "source": "mine", "logLabel": "Whey vanille, 30 g" }
  ],
  "total": { "kcal": 619, "protein": 43.3, "carbs": 84.5, "fat": 10.8 },
  "note": null
}
```

- `label` (de l'item) : le nom dans la table ; `food` : l'aliment tel que décrit ; `logLabel` : la ligne que le site écrit dans le journal pour cet aliment.
- `source` : `ciqual` (table Ciqual), `mine` (aliment perso), `recipe` (recette du site), `estimate` (rien trouvé : valeurs estimées par l'IA).
- `foodRef` : `ciqual:<code>`, `mine:<UUID>` (l'uuid de l'aliment perso, en majuscules comme les références du téléphone), `null` pour une recette ou une estimation.
- `confidence` : `haute`, `moyenne` (quantité approximative) ou `basse` (aliment ou quantité devinés) : à faire vérifier.
- `kcal` entier, macros à 0,1 g. `note` : une phrase si une quantité est très incertaine, sinon `null` (avec une photo : toujours une phrase sur ce qu'il faut vérifier).
- Erreurs : portes IA (`nutrition`), `422` `"L'IA n'a reconnu aucun aliment."` ou `"L'IA a renvoyé une réponse illisible."`, `500` `"L'IA n'a pas pu estimer ce repas. Réessaie dans un instant."`.

#### `GET /api/ios/meal-plan`

```json
{
  "status": "ready",
  "error": null,
  "startedAt": null,
  "plan": {
    "createdAt": "2026-12-14T09:12:40Z",
    "summary": "Des plats simples, riches en protéines, prêts en 20 minutes.",
    "tips": ["Cuis le riz pour deux jours."],
    "options": { "start": "2026-12-15", "days": 2, "meals": ["dejeuner", "diner"], "eaten": true, "batch": true, "note": null },
    "days": [
      {
        "index": 0,
        "date": "2026-12-15",
        "title": "Lundi 15 décembre · séance",
        "training": true,
        "total": { "kcal": 1520, "protein": 112, "carbs": 160, "fat": 45 },
        "meals": [
          {
            "index": 0,
            "meal": "dejeuner",
            "mealLabel": "Déjeuner",
            "title": "Riz, poulet et brocolis",
            "minutes": 20,
            "leftover": false,
            "logged": false,
            "steps": ["Cuis le riz.", "Fais dorer le poulet."],
            "total": { "kcal": 690, "protein": 52.4, "carbs": 80.1, "fat": 14.2 },
            "target": { "kcal": 700, "protein": 50, "carbs": 85, "fat": 20 },
            "items": [
              { "label": "Riz blanc, cuit", "food": "Riz", "grams": 200, "kcal": 260, "protein": 5.4, "carbs": 56, "fat": 0.6, "foodRef": "ciqual:9100", "source": "ciqual", "logLabel": "Riz blanc, cuit, 200 g" }
            ]
          }
        ]
      }
    ],
    "shopping": [
      { "label": "Riz blanc, cuit", "grams": 400 }
    ]
  },
  "defaults": { "start": "2026-12-14", "days": 1, "meals": ["petit_dejeuner", "dejeuner", "collation", "diner"], "eaten": true, "batch": false, "note": null, "diet": "omnivore", "meals_per_day": 4, "allergies": "", "dislikes": "", "budget": "moyen", "cook_minutes": 30 },
  "choices": {
    "days": [1, 2, 3, 5, 7],
    "meals": [{ "value": "petit_dejeuner", "label": "Petit-déjeuner" }, { "value": "dejeuner", "label": "Déjeuner" }, { "value": "collation", "label": "Collation" }, { "value": "diner", "label": "Dîner" }],
    "diet": [{ "value": "omnivore", "label": "Je mange de tout" }, { "value": "pescetarien", "label": "Pescétarien" }, { "value": "vegetarien", "label": "Végétarien" }, { "value": "vegan", "label": "Végan" }, { "value": "halal", "label": "Halal" }, { "value": "sans_porc", "label": "Sans porc" }],
    "meals_per_day": [2, 3, 4, 5, 6],
    "budget": [{ "value": "serre", "label": "Serré" }, { "value": "moyen", "label": "Moyen" }, { "value": "large", "label": "Large" }],
    "cook_minutes": [10, 20, 30, 45, 60]
  }
}
```

- `status` : `none` (pas de plan), `running` (en préparation : 1 à 2 minutes, interroger toutes les 10 à 15 s, ou attendre la notification « Tes repas sont prêts »), `ready`, `failed` (`error` dit pourquoi ; `plan` peut alors être le plan précédent). `startedAt` : début de la préparation en cours ou ratée.
- Les valeurs (`kcal`, `protein`, `carbs`, `fat`) : entiers pour le `total` d'un jour ; entiers ou `null` pour `target` (besoins inconnus : profil incomplet) ; pour le `total` d'un repas et pour un aliment, `kcal` entier et macros à 0,1 g, comme pour l'estimation.
- `leftover` : reste d'un plat cuisiné la veille (`minutes` 0, `steps` vide). `logged` : déjà ajouté au journal.
- `defaults` et `choices` : le formulaire « Préparer mes repas » du site, avec les préférences enregistrées du compte.

Pour ajouter un repas du plan au journal, le téléphone note lui-même une ligne par aliment (`logLabel`, valeurs de l'aliment, `meal`, jour `date`), puis le marque comme ajouté :

#### `POST /api/ios/meal-plan/logged`

Corps `{ "day": 0, "meal": 0 }` (les `index` du jour et du repas). Réponse : comme `GET /api/ios/meal-plan`, avec `logged: true` pour ce repas. `404` `"Ce repas n'est plus dans ton plan."`.

#### `POST /api/ios/meal-plan`

Lance la préparation en arrière-plan. Corps (le formulaire du site, tout est facultatif) :

```json
{
  "start": "2026-12-15",
  "days": 2,
  "meals": ["dejeuner", "diner"],
  "eaten": true,
  "batch": true,
  "note": "Je mange au self le midi.",
  "diet": "omnivore",
  "meals_per_day": 4,
  "allergies": "arachide",
  "dislikes": "poisson",
  "budget": "moyen",
  "cook_minutes": 20
}
```

- `start` : pas avant aujourd'hui (sinon aujourd'hui). `days` : 1 à 7. `meals` : vide ou absent, tous les repas. `eaten` (vrai par défaut) : aujourd'hui, viser ce qui reste d'après le journal **du site** (synchroniser avant). `batch` : cuisiner moins souvent.
- `diet`, `meals_per_day`, `allergies`, `dislikes`, `budget`, `cook_minutes` sont enregistrés dans les préférences nutrition du compte, comme sur le site.
- Réponse `202` : comme `GET`, avec `"status": "running"`. Déjà en préparation : `409` avec `error` (`"Des repas sont déjà en préparation. Attends qu'ils soient prêts avant d'en demander d'autres."`) et les champs de `GET`. Portes IA (`nutrition`) : la limite du jour est vérifiée avant de lancer.

#### `DELETE /api/ios/meal-plan`

Efface le plan et l'échec éventuel (`status` redevient `none`, sur le site aussi). Réponse : comme `GET`. Pendant une préparation : `409` (`"Des repas sont en préparation : attends qu'ils soient prêts."`, avec les champs de `GET`).

### Bilans

Un bilan enregistré a deux formes : `text`, le Markdown montré dans le chat du site, et `review`, sa forme structurée (`null` pour un ancien bilan écrit en texte) :

```json
{
  "verdict": "progres",
  "headline": "Bonne séance, le développé couché repart",
  "highlights": [{ "exercise": "Développé couché", "detail": "82,5 kg × 8, +2,5 kg", "trend": "up" }],
  "attention": "Rowing bloqué depuis 3 séances",
  "next": [{ "exercise": "Développé couché", "target": "85 kg × 6 à 8" }],
  "sessions": []
}
```

`verdict` : `progres`, `stable` ou `recul` (« En progrès », « Stable », « En recul ») ; `trend` : `up`, `flat` ou `down` ; `attention` : `null` s'il n'y a rien ; `sessions` : seulement pour le bilan de la semaine (les séances de la semaine suivante).

#### `POST /api/ios/workouts/:uuid/review`

Bilan IA de la séance terminée `:uuid` (elle doit déjà être synchronisée). Pas de corps.

```json
{
  "text": "**En progrès** · Bonne séance, le développé couché repart\n\n- **Développé couché** : 82,5 kg × 8, +2,5 kg (progrès)",
  "review": { "verdict": "progres", "headline": "Bonne séance, le développé couché repart", "highlights": [{ "exercise": "Développé couché", "detail": "82,5 kg × 8, +2,5 kg", "trend": "up" }], "attention": null, "next": [], "sessions": [] },
  "facts": [{ "label": "Durée", "value": "55 min" }, { "label": "Exercices", "value": "4" }, { "label": "Séries", "value": "14" }, { "label": "Volume", "value": "8 450 kg" }]
}
```

`facts` : les chiffres de la séance calculés par le site (pas par l'IA). Séance inconnue ou pas terminée : `404` `"Séance introuvable sur le site : synchronise d'abord."`. Portes IA (`review`).

#### `GET /api/ios/workouts/:uuid/review`

Le bilan déjà fait, sans IA : même réponse, avec `"text": null, "review": null` s'il n'y en a pas.

#### `GET /api/ios/weekly-review`

Le dernier bilan de la semaine, ou `null` :

```json
{
  "text": "**En progrès** · 4 séances sur 4, régulier\n\n**Semaine prochaine** : Push, Pull, Jambes",
  "review": { "verdict": "progres", "headline": "4 séances sur 4, régulier", "highlights": [], "attention": null, "next": [], "sessions": ["Push", "Pull", "Jambes"] },
  "createdAt": "2026-12-13T18:00:00Z",
  "weekStart": "2026-12-07"
}
```

`weekStart` : le lundi de la semaine. Le site l'écrit tout seul le dimanche à partir de 18 h (s'il y a eu une séance) et le poste aussi dans le chat du coach.

#### `POST /api/ios/weekly-review`

L'écrit maintenant (la semaine en cours à partir du dimanche 18 h, sinon la précédente ; il remplace celui de la même semaine). Réponse : comme `GET`. Portes IA (`weekly` : un par 7 jours, `429` `"Le bilan de la semaine a déjà été fait."`).

## Compte

Les pages Profil public, Réglages et Mes données du site, sans ce qui touche l'IA (voir [Fonctions IA](#fonctions-ia)) ni la page web elle-même (notifications du navigateur, installation de l'appli web, disposition du tableau de bord). Chaque route reprend le code de la page qu'elle remplace : mêmes contrôles, mêmes messages. Pas d'IA ici.

### Profil public

Une page que tout le monde peut ouvrir sans compte, `https://<site>/u/<pseudo>` (`src/publicProfile.ts`). Elle ne montre rien tant que `enabled` est faux.

#### `GET /api/ios/public-profile`

```json
{
  "enabled": true,
  "slug": "paul-ios",
  "suggestedSlug": null,
  "name": "Paulo",
  "bio": "Trois séances par semaine",
  "avatar": {
    "url": "https://fonte.nullpoint.fr/avatars/u3/6f1c2a4e-1b9d-4f37-a1c2-0e5b7d9c3f21.jpg?expires=1765843200&signature=9c1e…",
    "expiresAt": "2026-12-15T23:00:00Z",
    "download": "/api/ios/public-profile/avatar"
  },
  "sections": [
    { "key": "stats", "label": "Mes chiffres des 7 derniers jours (séances, séries, volume, temps)", "shown": true },
    { "key": "streak", "label": "Ma régularité (semaines d'affilée)", "shown": false },
    { "key": "muscles", "label": "Les muscles travaillés en 3D, 7 derniers jours", "shown": false },
    { "key": "records", "label": "Mes meilleures charges", "shown": true },
    { "key": "recent", "label": "Mes dernières séances", "shown": false },
    { "key": "since", "label": "Ma date d'inscription", "shown": false }
  ],
  "url": "https://fonte.nullpoint.fr/u/paul-ios"
}
```

- `slug` : `""` tant que le profil n'a jamais été enregistré ; `suggestedSlug` est alors le pseudo que la page propose (tiré du nom, avec un numéro s'il est pris), sinon `null`. `url` : `null` sans pseudo.
- `name` : le nom affiché, le prénom du compte par défaut. `bio` : `""` si vide.
- `sections` : les six parties que la page peut montrer, dans l'ordre de la page, avec leur libellé ; `shown` dit si elle est choisie. Par défaut : `stats`, `streak`, `muscles`, `records`. Jamais montrés : e-mail, poids, mensurations, photos de progression, nutrition, notes, coach.
- `avatar` : `null` sans photo. `url` est une adresse signée de 6 h (après `expiresAt`, relire le profil) ; elle ne marche que **pendant que le profil est public**. Pour afficher la photo dans l'app quel que soit l'état du profil, utiliser `download` avec le jeton (route suivante).

#### `GET /api/ios/public-profile/avatar`

La photo elle-même (`image/jpeg`, `image/png`, `image/gif` ou `image/webp`), avec le jeton. `404` `{ "error": "Pas de photo de profil." }` sans photo.

#### `PUT /api/ios/public-profile`

Enregistre le profil (bouton « Enregistrer » de la page). Toutes les clés sont facultatives ; celles qui manquent gardent leur valeur.

```json
{ "enabled": true, "slug": "paul-ios", "name": "Paulo", "bio": "Trois séances par semaine", "sections": ["stats", "records"] }
```

- `slug` : 3 à 30 caractères, lettres minuscules, chiffres et tirets, sans tiret au début ni à la fin (les majuscules sont mises en minuscules). Absent et jamais choisi : `suggestedSlug` est pris, comme le champ prérempli de la page.
- `name` : 40 caractères au plus ; `bio` : 160 ; `""` ou `null` les vide. `sections` : les clés de `sections` à montrer (liste complète, l'ordre ne compte pas).
- Réponse : comme `GET`.

| Cas | Statut | `error` |
| --- | --- | --- |
| Pseudo mal formé | 422 | `3 à 30 caractères : lettres minuscules, chiffres et tirets, sans tiret au début ni à la fin.` |
| Pseudo pris par un autre compte | 422 | `Ce pseudo est déjà pris.` |
| Pseudo vide | 422 | `Choisis un pseudo.` |
| Nom ou bio trop longs | 422 | `Le nom affiché fait 40 caractères au plus.`, `La bio fait 160 caractères au plus.` |
| Partie inconnue | 422 | `Parties inconnues : choisis parmi stats, streak, muscles, records, recent, since.` |
| `enabled` pas booléen | 422 | `Indique enabled : true ou false.` |

Rien n'est enregistré en cas d'erreur.

#### `POST /api/ios/public-profile/avatar`

Envoie la photo de profil, en base64 (avec ou sans préfixe `data:image/jpeg;base64,`) :

```json
{ "image": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA…" }
```

- Comme le champ de la page : une image JPEG, PNG, GIF ou WebP (reconnue d'après son contenu, pas d'après un nom), **4 Mo au plus** une fois décodée. Le site la range telle quelle (dossier privé `storage/avatars`) : l'app la recadre en carré et la réduit (500 × 500 px, comme le navigateur sur le site) avant l'envoi.
- L'ancienne photo est supprimée. Si aucun pseudo n'a jamais été enregistré, `suggestedSlug` est enregistré avec la photo (le profil reste privé).
- Réponse : comme `GET`.
- `422` : `"Envoie une photo : image en base64 dans « image »."` (vide ou pas du base64), `"Envoie une image JPEG, PNG, GIF ou WebP."`, `"La photo dépasse 4 Mo."`.

#### `DELETE /api/ios/public-profile/avatar`

Retire la photo (le fichier est supprimé). Pas de corps. Réponse : comme `GET`, avec `"avatar": null`.

### Réglages

#### `GET /api/ios/settings`

```json
{
  "account": { "name": "Paul", "email": "paul@exemple.fr" },
  "schedule": { "days": ["mo", "we", "fr"], "time": "18:00", "duration": 75 },
  "days": [
    { "value": "mo", "label": "Lundi" }, { "value": "tu", "label": "Mardi" }, { "value": "we", "label": "Mercredi" },
    { "value": "th", "label": "Jeudi" }, { "value": "fr", "label": "Vendredi" }, { "value": "sa", "label": "Samedi" },
    { "value": "su", "label": "Dimanche" }
  ],
  "proteinGoal": { "grams": 140, "custom": false },
  "calendar": {
    "url": "https://fonte.nullpoint.fr/calendar/Xq3vN0aB7kLm2PzR8tYw4cDe.ics",
    "webcal": "webcal://fonte.nullpoint.fr/calendar/Xq3vN0aB7kLm2PzR8tYw4cDe.ics",
    "online": true
  }
}
```

- `account` : pour l'affichage et la confirmation de [suppression du compte](#delete-apiiosaccount).
- `schedule` : le planning de Réglages. `days` : les jours d'entraînement (`mo` … `su`, dans l'ordre de la semaine) ; `time` : l'heure de début, `HH:MM`, heure de Paris ; `duration` : en minutes. Le site place dessus les prochaines séances de la rotation, dans l'agenda abonné. `days` (à la racine) : les choix, avec leur libellé.
- `proteinGoal` : l'objectif de protéines par jour. `custom: false` : calculé par le site (1,8 g par kg du dernier poids, selon l'objectif ; 120 g sans poids).
- `calendar` : le lien d'abonnement à l'agenda (`.ics`, mis à jour toutes les heures par l'agenda). `webcal` l'ouvre dans Calendrier (`UIApplication.open`) : iOS propose de s'abonner. Le lien donne accès aux séances sans mot de passe : à garder pour soi. `online` : faux si le site n'est pas en HTTPS (l'agenda ne pourrait pas le joindre).

#### `PUT /api/ios/settings`

Toutes les clés facultatives (dans `schedule` aussi) ; celles qui manquent gardent leur valeur.

```json
{ "schedule": { "days": ["mo", "we", "fr"], "time": "07:30", "duration": 60 }, "proteinGoal": 150 }
```

- `proteinGoal` : un entier de 20 à 400 (grammes par jour), ou `null` pour revenir au calcul du site.
- Réponse : comme `GET`. Tout est vérifié avant d'enregistrer : en cas d'erreur, rien ne change.
- `422` : `"Jours inconnus : choisis parmi mo, tu, we, th, fr, sa, su."`, `"Heure invalide : HH:MM, par exemple 18:30."`, `"Durée d'une séance : de 15 à 240 minutes."`, `"Objectif de protéines : de 20 à 400 g par jour, ou null pour le calcul automatique."`, `"schedule doit être un objet."`.

#### `POST /api/ios/settings/calendar`

« Nouveau lien » : un nouveau lien d'agenda ; l'ancien cesse de marcher tout de suite (les agendas abonnés devront prendre le nouveau, l'app le dit avant). Pas de corps. Réponse : comme `GET`.

### Suppression du compte

#### `DELETE /api/ios/account`

Comme « Supprimer mon compte » dans Réglages : l'utilisateur retape **son adresse e-mail** (pas son mot de passe ; la casse et les espaces autour ne comptent pas).

```json
{ "confirm": "paul@exemple.fr" }
```

Tout est effacé tout de suite et pour de bon (`src/erase.ts`) : séances, programmes, records, mesures, photos, journal, coach, profil public et sa photo, jetons du téléphone. Réponse :

```json
{ "ok": true }
```

Ensuite, le jeton ne marche plus (`401`) : l'app oublie le jeton et ses données synchronisées (ou les garde en local, au choix de l'app), puis revient à l'écran de connexion. Proposer d'abord la [sauvegarde](#get-apiiosdataexport).

| Cas | Statut | `error` |
| --- | --- | --- |
| Adresse absente ou différente | 422 | `L'adresse ne correspond pas. Rien n'a été supprimé.` |
| Seul administrateur du site | 409 | `Tu es le seul administrateur : donne ce rôle à un autre compte avant de supprimer le tien.` |

### Mes données

#### `GET /api/ios/data/export`

Les fichiers des boutons de la page, avec le jeton, en téléchargement (`Content-Disposition: attachment`) :

| `?format=` | Fichier | `Content-Type` |
| --- | --- | --- |
| `backup` (par défaut) | `muscu-sauvegarde-AAAA-MM-JJ.json` : tout le compte (exercices, séances types, historique, mesures, journal, aliments perso, recettes, coach, réglages), à restaurer avec l'import `backup` | `application/json; charset=utf-8` |
| `csv` | `muscu-historique-AAAA-MM-JJ.csv` : les séances terminées, une ligne par série (UTF-8 avec BOM, pour Excel), à réimporter avec l'import `muscu` ou `auto` | `text/csv; charset=utf-8` |

Autre format : `422` `"Format d'export inconnu : csv ou backup."`. L'app enregistre le fichier (`fileExporter`, feuille de partage).

#### `POST /api/ios/data/import`

Un fichier choisi dans l'app (`fileImporter`), envoyé dans le JSON (70 Mo au plus pour toute la requête) :

```json
{ "format": "auto", "content": "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,…", "encoding": "text", "pounds": false }
```

- `format` :

  | Valeur | Fichier | Effet |
  | --- | --- | --- |
  | `auto` | CSV de Fonte, Strong ou Hevy, reconnu d'après ses colonnes | ajoute l'historique |
  | `muscu` | CSV « Exporter l'historique » de Fonte | ajoute l'historique |
  | `strong` | CSV de Strong (Profil › Réglages › Exporter les données) | ajoute l'historique |
  | `hevy` | CSV de Hevy (Profil › Réglages › Exporter et importer › Exporter les séances) | ajoute l'historique |
  | `backup` | sauvegarde Fonte (`.json`) | **remplace** toutes les données du compte |

- `content` : le contenu du fichier, en texte (`"encoding": "text"`, par défaut) ou en base64 (`"encoding": "base64"`, plus sûr pour un fichier dont on ne connaît pas l'encodage : il est lu en UTF-8). Taille du fichier : 10 Mo au plus pour un CSV, 50 Mo pour une sauvegarde, comme sur la page.
- `pounds` : charges du CSV en livres, converties en kg (`false` par défaut). Ignoré pour `backup`.
- Import d'historique : les séances déjà présentes (même date et heure de début) sont ignorées, donc importer deux fois le même fichier ne crée pas de doublon ; les exercices inconnus sont créés (muscle deviné d'après le nom).
- Restauration : toutes les données actuelles du compte sont remplacées par celles du fichier (le site garde une copie des données remplacées). L'app demande confirmation avant, comme la page (« Remplacer mes données »).

Réponse d'un import d'historique, avec le message de la page (`title`, `body`) :

```json
{
  "kind": "history",
  "title": "1 séance(s) importée(s)",
  "body": "2 séries (format Strong). 1 exercice(s) créé(s) : Hack Squat (Machine).",
  "format": "strong",
  "formatLabel": "Strong",
  "workouts": 1,
  "sets": 2,
  "exercises": ["Hack Squat (Machine)"],
  "skipped": 0
}
```

`format` : celui qui a été lu (utile avec `auto`) ; `exercises` : les exercices créés ; `skipped` : les séances déjà présentes.

Réponse d'une restauration :

```json
{ "kind": "backup", "title": "Sauvegarde restaurée", "body": "42 séance(s), 610 série(s), 4 séance(s) type, 37 exercice(s).", "workouts": 42, "sets": 610, "routines": 4, "exercises": 37 }
```

**Après un import, le téléphone lance une synchro** (`POST /api/ios/sync` avec son curseur) : les lignes créées, modifiées ou supprimées par l'import ont changé de révision (déclencheurs de la migration 0026), elles arrivent dans `workouts`, `exercises`… et `deleted`. Après une restauration, les lignes du fichier gardent leur uuid : celles que le téléphone connaît déjà reviennent comme modifiées, pas supprimées ; celles qui ne sont pas dans le fichier arrivent dans `deleted`. Les réglages restaurés (planning, objectif de protéines) se relisent avec `GET /api/ios/settings`.

| Cas | Statut | `error` |
| --- | --- | --- |
| Format inconnu | 422 | `Format d'import inconnu : auto, muscu, strong, hevy, backup.` |
| Pas de `content` | 422 | `Choisis un fichier.` |
| `encoding` inconnu | 422 | `encoding : text ou base64.` |
| Fichier trop gros | 422 | `Fichier trop gros : 10 Mo au plus.` (`50 Mo` pour une sauvegarde) |
| CSV pas reconnu | 422 | `Format non reconnu : exporte depuis Fonte, Strong ou Hevy (fichier CSV).` |
| CSV vide, sans série | 422 | `Fichier vide ou illisible.`, `Aucune série trouvée dans ce fichier.` |
| Pas une sauvegarde | 422 | `Ce fichier n'est pas une sauvegarde Fonte.` (ou `… (JSON illisible).`) |

## Mise en place sur le serveur

- La migration `0026_add_ios_api` tourne au démarrage. Elle ajoute `uuid`, `updated_at` et `sync_rev` aux tables synchronisées et leur donne un uuid à toutes ; elle crée `api_tokens`, `sync_clock`, `sync_deletions` et les déclencheurs SQLite. Si une ancienne version de la synchro avait déjà ajouté certaines colonnes ou tables, les colonnes sont gardées (uuid remis en minuscules, invalides ou en double remplacés), une table incompatible est renommée en `<table>_legacy`, et les déclencheurs inconnus de ces tables sont remplacés.
- Une migration future qui reconstruit une de ces tables avec Knex (certains `alterTable()` sous SQLite) perd ses déclencheurs : elle doit appeler `syncTriggers()` de la migration 0026.
- Rien à régler dans `.env` : l'IA utilise `COACH_API_KEY` et les limites de `src/quota.ts`, comme le site.
