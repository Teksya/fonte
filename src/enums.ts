// Fixed sets of values of the app, as Navette enums (labels, colors, descriptions).
import { defineEnum, type EnumValue } from '@navette-js/support';

/**
 * Rate of perceived exertion. Values are written "6.0", "7.5"… so that JavaScript keeps them in this order
 * (integer-like keys such as "6" would be moved before "7.5").
 */
export const Rpe = defineEnum({
    '6.0': { label: '6 · facile', description: '4 répétitions ou plus en réserve : échauffement, technique.', color: 'gray' },
    '7.0': { label: '7 · modéré', description: '3 répétitions en réserve.', color: 'info' },
    '7.5': { label: '7,5', description: '2 à 3 répétitions en réserve.', color: 'info' },
    '8.0': { label: '8 · dur', description: '2 répétitions en réserve : la zone idéale pour progresser.', color: 'success' },
    '8.5': { label: '8,5', description: '1 à 2 répétitions en réserve.', color: 'success' },
    '9.0': { label: '9 · très dur', description: '1 seule répétition en réserve.', color: 'warning' },
    '9.5': { label: '9,5', description: 'Peut-être une de plus, pas sûr.', color: 'warning' },
    '10.0': { label: '10 · maximum', description: 'Impossible d\'en faire une de plus.', color: 'danger' },
});
export const rpeValue = (value: number | null | undefined) => (value === null || value === undefined ? null : Number(value).toFixed(1));

export const RPE_HELP = 'RPE = effort ressenti de 1 à 10. Compte les répétitions que tu aurais encore pu faire : 2 en réserve = RPE 8. Facultatif, mais ça aide le coach à savoir quand alléger.';

export const Muscle = defineEnum({
    pectoraux: { label: 'Pectoraux', color: 'danger' },
    dos: { label: 'Dos', color: 'info' },
    epaules: { label: 'Épaules', color: 'warning' },
    biceps: { label: 'Biceps', color: 'primary' },
    triceps: { label: 'Triceps', color: 'primary' },
    avant_bras: { label: 'Avant-bras', color: 'gray' },
    quadriceps: { label: 'Quadriceps', color: 'success' },
    ischios: { label: 'Ischio-jambiers', color: 'success' },
    fessiers: { label: 'Fessiers', color: 'success' },
    mollets: { label: 'Mollets', color: 'success' },
    abdos: { label: 'Abdominaux', color: 'gray' },
    lombaires: { label: 'Lombaires', color: 'gray' },
    cardio: { label: 'Cardio', color: 'gray' },
    autre: { label: 'Autre', color: 'gray' },
});
export type Muscle = EnumValue<typeof Muscle>;

export const Equipment = defineEnum({
    barre: { label: 'Barre', icon: 'o-minus' },
    halteres: { label: 'Haltères', icon: 'o-scale' },
    machine: { label: 'Machine', icon: 'o-cog-6-tooth' },
    poulie: { label: 'Poulie', icon: 'o-link' },
    poids_du_corps: { label: 'Poids du corps', icon: 'o-user' },
    kettlebell: { label: 'Kettlebell', icon: 'o-scale' },
    autre: { label: 'Autre', icon: 'o-ellipsis-horizontal' },
});

export const SetKind = defineEnum({
    weight: { label: 'Charge × répétitions', description: 'Barre, haltères, machine.' },
    bodyweight: { label: 'Poids du corps (+ lest)', description: 'Tu notes le lest ajouté, 0 sans lest.' },
    assisted: { label: 'Assisté', description: 'Tu notes l\'aide (machine, élastique) : moins c\'est mieux.' },
    time: { label: 'Durée', description: 'Gainage, tenue : tu notes les secondes.' },
    cardio: { label: 'Cardio', description: 'Tapis, vélo, rameur : tu notes la distance, la durée et la fréquence cardiaque.' },
});

export const Level = defineEnum({
    debutant: { label: 'Débutant', color: 'success', icon: 'o-academic-cap' },
    intermediaire: { label: 'Intermédiaire', color: 'warning', icon: 'o-fire' },
    avance: { label: 'Avancé', color: 'danger', icon: 'o-bolt' },
});

export const Role = defineEnum({
    admin: { label: 'Administrateur', color: 'primary', icon: 'o-shield-check' },
    user: { label: 'Utilisateur', color: 'gray', icon: 'o-user' },
});

/** Period of the "sets per muscle" chart, in days. Keys are not integer-like, to keep this order. */
export const ChartPeriod = defineEnum({
    d7: '7 derniers jours',
    d14: '14 derniers jours (÷2)',
    d28: '4 dernières semaines (÷4)',
});

/** Days of the week, Monday first (keys follow the iCalendar BYDAY names in lower case). */
export const Weekday = defineEnum({
    mo: 'Lundi',
    tu: 'Mardi',
    we: 'Mercredi',
    th: 'Jeudi',
    fr: 'Vendredi',
    sa: 'Samedi',
    su: 'Dimanche',
});

/** Photos of the exercises: free-exercise-db, public domain (https://github.com/yuhonas/free-exercise-db). */
export const IMAGE_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
export const imageUrl = (key: string | null | undefined, frame: 0 | 1 = 0) => (key ? `${IMAGE_BASE}${encodeURIComponent(key)}/${frame}.jpg` : null);

/** Source of an imported history file. */
export const ImportSource = defineEnum({
    auto: { label: 'Détection automatique', description: 'Reconnaît les exports de Fonte, Strong et Hevy.' },
    muscu: { label: 'Fonte', description: 'Fichier « Exporter l\'historique » de cette application.' },
    strong: { label: 'Strong', description: 'Profil › Réglages › Exporter les données.' },
    hevy: { label: 'Hevy', description: 'Profil › Réglages › Exporter et importer › Exporter les séances.' },
});

export const Sex = defineEnum({
    homme: { label: 'Homme' },
    femme: { label: 'Femme' },
    autre: { label: 'Autre / ne pas préciser' },
});

export const Goal = defineEnum({
    muscle: { label: 'Prendre du muscle', description: 'Séries de 6 à 12 répétitions, volume progressif.' },
    force: { label: 'Gagner en force', description: 'Charges lourdes, peu de répétitions, mouvements de base.' },
    perte: { label: 'Perdre du gras', description: 'Garder le muscle pendant la perte de poids, un peu de cardio.' },
    forme: { label: 'Être en forme', description: 'Santé, énergie, posture : un peu de tout, sans pression.' },
    reprise: { label: 'Reprendre le sport', description: 'Après une pause ou une blessure : on y va doucement.' },
});

/** Where the user trains: decides which ready-made programs are suggested. */
export const GymAccess = defineEnum({
    salle: { label: 'Salle de sport', description: 'Barres, machines, poulies, haltères.' },
    halteres: { label: 'Maison avec haltères', description: 'Haltères, un banc éventuellement.' },
    corps: { label: 'Poids du corps', description: 'Sans matériel, ou presque (barre de traction, élastique).' },
});

/** Figures available for the top row of the dashboard. */
export const DashboardStat = defineEnum({
    seances: { label: 'Séances, 7 jours' },
    series: { label: 'Séries de travail, 7 jours' },
    volume: { label: 'Volume, 7 jours' },
    regularite: { label: 'Régularité (semaines d\'affilée)' },
    records: { label: 'Records, 30 jours' },
    proteines: { label: 'Protéines du jour' },
    poids: { label: 'Poids du corps' },
    duree: { label: 'Temps d\'entraînement, 7 jours' },
});

/** Blocks of the dashboard, each movable to a page of its own. */
export const DashboardBlock = defineEnum({
    muscles: { label: 'Muscles travaillés (corps 3D)', description: 'Séries de travail par semaine sur chaque muscle' },
    progress: { label: 'Courbe du 1RM estimé', description: 'Ton meilleur 1RM estimé de chaque séance, par exercice' },
    calendar: { label: 'Calendrier des séances', description: 'Tes séances faites, mois par mois' },
    records: { label: 'Records', description: 'Les séries qui ont battu ton 1RM estimé sur 30 jours' },
    stalled: { label: 'Stagnation', description: 'Les exercices dont le 1RM estimé ne bouge plus depuis 3 séances' },
    weight: { label: 'Courbe de poids du corps', description: 'Tes pesées et leur tendance' },
});

export const BlockPlace = defineEnum({
    dashboard: { label: 'Tableau de bord' },
    page: { label: 'Page à part' },
    hidden: { label: 'Masqué' },
});

export const BlockWidth = defineEnum({
    full: { label: 'Pleine largeur' },
    half: { label: 'Demi-largeur' },
});

/** How the coach talks, chosen in the onboarding (kept in the coach's profile). */
export const CoachTone = defineEnum({
    direct: { label: 'Direct', description: 'Court, sans détour : quoi faire et pourquoi.' },
    encourageant: { label: 'Encourageant', description: 'Positif, il souligne tes progrès.' },
    pedagogue: { label: 'Pédagogue', description: 'Il explique la technique et la logique derrière chaque conseil.' },
});

/** What the coach does right after the onboarding. */
export const CoachStart = defineEnum({
    programme: { label: 'Je garde le programme choisi', description: 'Le coach suit tes séances et te conseille à partir de là.' },
    sur_mesure: { label: 'Le coach me prépare un programme sur mesure', description: 'Il part de tes réponses (objectif, niveau, matériel, jours, blessures) et te propose tes séances dans le chat.' },
});

/** Meals of the food log, in the order of the day. */
export const Meal = defineEnum({
    petit_dejeuner: { label: 'Petit-déjeuner', icon: 'o-sun' },
    dejeuner: { label: 'Déjeuner', icon: 'o-clock' },
    collation: { label: 'Collation', icon: 'o-cake' },
    diner: { label: 'Dîner', icon: 'o-moon' },
});

/** Activity outside the gym: the base of the daily energy expenditure. */
export const DailyActivity = defineEnum({
    assis: { label: 'Plutôt assis', description: 'Bureau, études, télétravail : peu de marche dans la journée.' },
    debout: { label: 'Souvent debout', description: 'Commerce, enseignement, beaucoup de marche.' },
    physique: { label: 'Travail physique', description: 'Chantier, manutention, livraison à vélo…' },
});

/** Eating pattern, for the meal plans of the AI. */
export const Diet = defineEnum({
    omnivore: { label: 'Je mange de tout' },
    pescetarien: { label: 'Pescétarien' },
    vegetarien: { label: 'Végétarien' },
    vegan: { label: 'Végan' },
    halal: { label: 'Halal' },
    sans_porc: { label: 'Sans porc' },
});

/** Budget of the meal plans. */
export const FoodBudget = defineEnum({
    serre: { label: 'Serré', description: 'Œufs, légumineuses, surgelés, produits de base.' },
    moyen: { label: 'Moyen' },
    large: { label: 'Large' },
});
