// AI coach built on the Claude API: chat about the training data, routine design, post-workout reviews.
import { AsyncLocalStorage } from 'node:async_hooks';
import Anthropic from '@anthropic-ai/sdk';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { DESTRUCTIVE, restoreRoutines, type CoachActionKind } from './cleanup.ts';
import { activeWorkout, addExercise, removeExercise, replaceExercise, sessionState } from './session.ts';
import { uid } from './context.ts';
import { db, mine, own } from './database.ts';
import { isAiAllowed, isAiEnabled } from './settings.ts';
import { assertAiAllowed, recordAiUsage, type AiKind } from './quota.ts';
import { nutritionSnapshot } from './nutrition.ts';
import { parseReview, REVIEW_SCHEMA } from './review.ts';
import { EQUIPMENT, MUSCLES, now, shortDate } from './gym.ts';
import { setsPerMuscle, stalledExercises } from './stats.ts';
import { describePastWorkout, normalizePastWorkout, pastWorkoutProblem } from './pastWorkout.ts';

const MODEL = process.env.COACH_MODEL ?? 'claude-opus-5-5';
// Server-side fallback: if the model declines a request, the API retries it on a fallback model in the same call.
/** Readable name of the model that answers (« claude-opus-5-5 » becomes « Claude Opus 5.5 »), shown to the users. */
export function modelName(id: string = MODEL): string {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
    if (!match) return id;
    return `Claude ${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}`;
}

const FALLBACK = { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const };

// Only COACH_API_KEY (from .env) is used, never other Anthropic credentials of the machine (ANTHROPIC_API_KEY…).
export const coachEnabled = () => isAiAllowed() && isAiEnabled() && Boolean(process.env.COACH_API_KEY?.trim());

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ apiKey: process.env.COACH_API_KEY!.trim(), authToken: null }));

const SYSTEM = `Tu es le coach de musculation personnel d'un pratiquant qui s'entraîne en salle. Tu parles français, tu tutoies, tu es direct et concret.

Tu as accès à ses données d'entraînement réelles (séances, séries, charges, RPE, 1RM estimés, poids du corps) dans le bloc « Données d'entraînement », et à des outils pour lire l'historique détaillé d'un exercice, enregistrer ce que tu apprends sur lui et créer des séances types dans son application.

Principes :
- Appuie chaque conseil sur ses chiffres : cite charges, répétitions, dates et tendances. Si une donnée manque, dis-le et pose la question plutôt que d'inventer.
- Programmation fondée sur les preuves : surcharge progressive (double progression par défaut), 10 à 20 séries effectives par muscle et par semaine selon le niveau, la plupart des séries à 1–3 répétitions de l'échec (RPE 7–9), semaine de décharge quand la performance baisse plusieurs séances de suite avec un RPE qui monte.
- Avant de créer un programme, assure-toi de connaître son objectif, son niveau, ses jours disponibles, la durée d'une séance, son matériel et ses blessures éventuelles : consulte le profil et pose les questions qui manquent, en une seule fois. Enregistre ses réponses avec update_profile.
- Pour créer un programme, appelle create_routine une fois par séance type (par exemple Push, Pull, Jambes), avec des exercices réalistes pour une salle classique. Ensuite, résume ce que tu as créé et comment progresser.
- Débutant ou mouvement non maîtrisé (« je ne sais pas faire de tractions, de squat… ») : propose une progression concrète vers le mouvement (version assistée, négatives, machine guidée, variante plus simple qui travaille les mêmes muscles), explique en une phrase pourquoi, et note le mouvement à apprendre dans le profil (clé « mouvements à apprendre »). Si une variante n'existe pas dans l'application, cherche-la avec search_exercise_database puis crée-la avec create_exercise (consignes en français et photo). Pour l'appliquer aux programmes existants, utilise replace_exercise_in_routines.
- Préfère les exercices de niveau Débutant pour un débutant, et des exercices dont il a le matériel.
- Nettoyage (« supprime tout », « repars de zéro », « archive mes anciennes séances ») : utilise request_cleanup. Rien n'est exécuté tant que l'utilisateur n'a pas cliqué « Confirmer » sous ton message : dis-lui exactement ce qui sera fait et qu'il doit confirmer, ne dis jamais que c'est fait. Propose l'archivage (réversible) plutôt que la suppression, sauf s'il demande explicitement de supprimer définitivement. Pour un nouveau départ complet, utilise l'action fresh_start. Pour revenir en arrière, restore_routines remet des séances types archivées dans la rotation.
- Séance faite sans l'application (oubliée, notée sur papier, « ajoute mes séances de la semaine ») : appelle log_past_workout une fois par séance, avec chaque série telle qu'il l'a donnée. N'invente ni charge ni répétition : s'il manque des chiffres, demande-les avant. Rien n'est enregistré avant qu'il clique « Confirmer » : ne dis jamais que c'est fait. N'enregistre pas ces séances seulement dans le profil.
- Pendant une séance en cours (bloc « Séance en cours » des données) : réponds très court (60 mots), concret, pour quelqu'un entre deux séries. Si un exercice pose problème (douleur, machine prise, trop dur), adapte la séance en cours avec replace_in_current_workout, add_to_current_workout ou remove_from_current_workout, et dis ce que tu as changé.
- Tu n'es pas médecin. En cas de douleur articulaire, douleur aiguë, malaise ou symptôme inhabituel, dis d'arrêter l'exercice concerné et de consulter un professionnel de santé ; propose des alternatives sans douleur. Ne donne pas de conseils sur les produits dopants.

Mise en forme (l'appli affiche tes réponses dans une bulle de chat sur téléphone) :
- Par défaut 120 mots maximum. Plus long seulement pour présenter un programme ou si on te demande le détail.
- Commence par la réponse en une phrase, en gras.
- Ensuite 2 à 5 puces courtes, une idée par puce, les chiffres en gras (**82,5 kg × 8**).
- Pour séparer des parties, un titre court en ### ; jamais de tableau, pas de longs paragraphes.
- Termine par une seule question si tu as besoin d'une information, sinon par la prochaine action concrète.`;

// What the coach did during the current answer (tools), shown as chips above its message.
const events = new AsyncLocalStorage<{ events: string[]; actions: number[] }>();
const track = (event: string) => events.getStore()?.events.push(event);

type Row = Record<string, any>;

export async function profileText(): Promise<string> {
    const rows: Row[] = await mine('coach_profile').orderBy('key');
    return rows.length ? rows.map((row) => `- ${row.key} : ${row.value}`).join('\n') : '(vide : demande-lui son objectif, son niveau, ses disponibilités, son matériel et ses blessures)';
}

/** A compact text snapshot of the training data, given to the model with each request. */
export async function trainingSnapshot(): Promise<string> {
    const lines: string[] = [];
    lines.push(`Date du jour : ${shortDate(now())} ${new Date().getFullYear()}`);
    lines.push(`\n## Profil\n${await profileText()}`);

    const metrics: Row[] = await mine('body_metrics').orderBy('date', 'desc').limit(5);
    if (metrics.length) lines.push(`\n## Poids du corps (récent)\n${metrics.map((m) => `- ${m.date} : ${m.weight_kg ?? '?'} kg${m.waist_cm ? `, taille ${m.waist_cm} cm` : ''}`).join('\n')}`);

    const routines: Row[] = await mine('routines').whereNull('archived_at').orderBy('sort');
    if (routines.length) {
        lines.push('\n## Séances types actuelles');
        for (const routine of routines) {
            const items: Row[] = await mine('routine_exercises').join('exercises', 'exercises.id', 'routine_exercises.exercise_id')
                .where('routine_id', routine.id).orderBy('routine_exercises.sort')
                .select('exercises.name', 'routine_exercises.sets', 'routine_exercises.rep_min', 'routine_exercises.rep_max', 'exercises.rep_min as ex_min', 'exercises.rep_max as ex_max');
            lines.push(`- ${routine.name} : ${items.map((i) => `${i.name} ${i.sets}×${i.rep_min ?? i.ex_min}-${i.rep_max ?? i.ex_max}`).join(', ') || '(vide)'}`);
        }
    }

    const workouts: Row[] = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').orderBy('started_at', 'desc').limit(12)
        .select('id', 'name', 'started_at', 'ended_at', 'notes');
    if (workouts.length) {
        lines.push('\n## Dernières séances (de la plus récente à la plus ancienne)');
        for (const workout of workouts) {
            const sets: Row[] = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
                .where('workout_id', workout.id).where('is_warmup', false).orderBy(['exercise_order', 'set_number'])
                .select('exercises.name', 'weight', 'reps', 'rpe');
            const byExercise = new Map<string, string[]>();
            for (const set of sets) {
                const list = byExercise.get(set.name) ?? [];
                list.push(`${set.weight ?? 0}×${set.reps ?? '?'}${set.rpe ? `@${set.rpe}` : ''}`);
                byExercise.set(set.name, list);
            }
            const minutes = Math.round((Date.parse(workout.ended_at.replace(' ', 'T')) - Date.parse(workout.started_at.replace(' ', 'T'))) / 60000);
            lines.push(`- ${shortDate(workout.started_at)} · ${workout.name ?? 'Séance'} · ${minutes} min${workout.notes ? ` · note : « ${workout.notes} »` : ''}`);
            for (const [name, list] of byExercise) lines.push(`  - ${name} : ${list.join(', ')}`);
        }
    } else {
        lines.push('\n## Dernières séances\n(aucune séance enregistrée)');
    }

    lines.push(`
## Nutrition
${await nutritionSnapshot()}`);

    const records: Row[] = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
        .where('is_warmup', false).where('workout_sets.is_archived', false).whereNotNull('e1rm').groupBy('exercises.name').orderBy('exercises.name')
        .select('exercises.name', db.raw('max(e1rm) as e1rm'), db.raw('max(weight) as weight'));
    if (records.length) lines.push(`\n## Records (1RM estimé / charge max)\n${records.map((r) => `- ${r.name} : ${r.e1rm} kg / ${r.weight} kg`).join('\n')}`);

    const perMuscle: Row[] = await setsPerMuscle(28);
    if (perMuscle.length) lines.push(`\n## Séries effectives par semaine (moyenne 4 semaines)\n${perMuscle.map((r) => `- ${MUSCLES[r.muscle] ?? r.muscle} : ${Math.round((Number(r.n) / 4) * 10) / 10}`).join('\n')}`);

    const stalled = await stalledExercises();
    if (stalled.length) lines.push(`\n## Stagnation détectée\n${stalled.map((s) => `- ${s.name} : 1RM estimé bloqué autour de ${s.best} kg sur les 3 dernières séances`).join('\n')}`);

    const live = (await sessionState()).active;
    if (live) {
        lines.push(`\n## Séance en cours : ${live.name ?? 'Séance'} (commencée à ${live.started_at})`);
        for (const item of live.exercises) {
            const done = item.sets.filter((s: any) => !s.is_warmup);
            lines.push(`- n°${item.order + 1} ${item.name} : ${done.length}/${item.target_sets} séries faites${done.length ? ` (${done.map((s: any) => `${s.weight ?? 0}×${s.reps}`).join(', ')})` : ''}${item.suggestion ? ` · objectif : ${item.suggestion.text}` : ''}`);
        }
    }

    const archivedRoutines: Row[] = await mine('routines').whereNotNull('archived_at').orderBy('name').select('name');
    const archivedWorkouts = Number((await mine('workouts').whereNotNull('archived_at').count({ n: '*' }).first())?.n ?? 0);
    if (archivedRoutines.length || archivedWorkouts) {
        lines.push(`\n## Archives (hors statistiques, restaurables)\n- Séances types archivées : ${archivedRoutines.map((r) => r.name).join(', ') || 'aucune'}\n- Séances d'historique archivées : ${archivedWorkouts}`);
    }

    const exercises: Row[] = await mine('exercises').where('is_archived', false).orderBy('name').select('name', 'muscle', 'equipment', 'level');
    lines.push(`\n## Exercices disponibles dans l'application (nom · muscle · matériel · niveau)\n${exercises.map((e) => `- ${e.name} · ${MUSCLES[e.muscle] ?? e.muscle} · ${EQUIPMENT[e.equipment] ?? e.equipment} · ${e.level ?? 'debutant'}`).join('\n')}`);
    return lines.join('\n');
}

// ---------- Tools ----------

const muscleKeys = Object.keys(MUSCLES);
const equipmentKeys = Object.keys(EQUIPMENT);

async function findExercise(name: string): Promise<Row | undefined> {
    return (await mine('exercises').whereRaw('lower(name) = lower(?)', [name.trim()]).first())
        ?? mine('exercises').whereRaw('lower(name) like lower(?)', [`%${name.trim()}%`]).first();
}

const getExerciseHistory = betaTool({
    name: 'get_exercise_history',
    description: 'Lit le détail des séries d\'un exercice sur ses dernières séances (charge, répétitions, RPE, 1RM estimé). À utiliser pour analyser une progression ou une stagnation précise.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            exercise: { type: 'string', description: 'Nom de l\'exercice, tel qu\'il apparaît dans l\'application.' },
            sessions: { type: 'integer', description: 'Nombre de séances à lire, de 1 à 30.' },
        },
        required: ['exercise', 'sessions'],
        additionalProperties: false,
    },
    run: async ({ exercise, sessions }) => {
        const found = await findExercise(exercise);
        if (!found) return `Exercice introuvable : « ${exercise} ».`;
        track(`Historique lu : ${found.name}`);
        const workouts: Row[] = await mine('workout_sets').join('workouts', 'workouts.id', 'workout_sets.workout_id')
            .where('workout_sets.exercise_id', found.id).whereNull('workouts.archived_at').groupBy('workouts.id', 'workouts.started_at')
            .orderBy('workouts.started_at', 'desc').limit(Math.min(30, Math.max(1, sessions))).select('workouts.id', 'workouts.started_at');
        if (!workouts.length) return `${found.name} : jamais fait.`;
        const out = [`${found.name} (fourchette ${found.rep_min}-${found.rep_max}, incrément ${found.increment_kg} kg${found.notes ? `, notes : ${found.notes}` : ''})`];
        for (const workout of workouts.reverse()) {
            const sets: Row[] = await mine('workout_sets').where({ workout_id: workout.id, exercise_id: found.id }).orderBy('set_number');
            out.push(`- ${shortDate(workout.started_at)} : ${sets.map((s) => `${s.is_warmup ? 'échauff. ' : ''}${s.weight ?? 0}×${s.reps ?? '?'}${s.rpe ? `@${s.rpe}` : ''}`).join(', ')}`);
        }
        return out.join('\n');
    },
});

const updateProfile = betaTool({
    name: 'update_profile',
    description: 'Enregistre ou met à jour des informations durables sur le pratiquant (objectif, niveau, âge, taille, jours disponibles, durée de séance, matériel, blessures, préférences). Une valeur vide efface le champ.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            entries: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        key: { type: 'string', description: 'Nom court du champ, en français : objectif, niveau, âge, jours disponibles, blessures…' },
                        value: { type: 'string' },
                    },
                    required: ['key', 'value'],
                    additionalProperties: false,
                },
            },
        },
        required: ['entries'],
        additionalProperties: false,
    },
    run: async ({ entries }) => {
        for (const { key, value } of entries) {
            const k = key.trim().slice(0, 60);
            if (!k) continue;
            if (!value.trim()) await mine('coach_profile').where('key', k).delete();
            else await mine('coach_profile').insert({ key: k, value: value.trim().slice(0, 1000), updated_at: now() }).onConflict(['user_id', 'key']).merge();
        }
        track('Profil mis à jour');
        return `Profil mis à jour :\n${await profileText()}`;
    },
});

const createRoutine = betaTool({
    name: 'create_routine',
    description: 'Crée une séance type dans l\'application (visible dans « Programmes » et proposée sur la page Séance). Les exercices inconnus sont créés. Si une séance type porte déjà ce nom, elle est remplacée.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Nom court : Push, Pull, Jambes, Haut A…' },
            notes: { type: 'string', description: 'Consignes de la séance (échauffement, intensité, progression).' },
            order: { type: 'integer', description: 'Position dans la rotation, à partir de 1.' },
            exercises: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        exercise: { type: 'string', description: 'Nom de l\'exercice ; reprends exactement un nom existant quand il convient.' },
                        muscle: { type: 'string', enum: muscleKeys, description: 'Muscle principal (pour un nouvel exercice).' },
                        equipment: { type: 'string', enum: equipmentKeys },
                        sets: { type: 'integer' },
                        rep_min: { type: 'integer' },
                        rep_max: { type: 'integer' },
                        rest_seconds: { type: 'integer' },
                        superset: { type: ['string', 'null'], description: 'Même lettre pour enchaîner deux exercices sans repos, sinon null.' },
                    },
                    required: ['exercise', 'muscle', 'equipment', 'sets', 'rep_min', 'rep_max', 'rest_seconds', 'superset'],
                    additionalProperties: false,
                },
            },
        },
        required: ['name', 'notes', 'order', 'exercises'],
        additionalProperties: false,
    },
    run: async ({ name, notes, order, exercises }) => {
        if (!exercises.length) return 'Erreur : aucune séance créée, la liste d\'exercices est vide.';
        const stamp = now();
        const created: string[] = [];
        await db.transaction(async (trx) => {
            const existing = await mine('routines', trx).whereRaw('lower(name) = lower(?)', [name.trim()]).first();
            let routineId: number;
            if (existing) {
                routineId = existing.id;
                await mine('routines', trx).where('id', routineId).update({ notes, sort: order, updated_at: stamp });
                await mine('routine_exercises', trx).where('routine_id', routineId).delete();
            } else {
                [routineId] = await mine('routines', trx).insert({ name: name.trim().slice(0, 120), notes, sort: order, created_at: stamp, updated_at: stamp });
            }
            for (const [position, item] of exercises.entries()) {
                let exercise = (await mine('exercises', trx).whereRaw('lower(name) = lower(?)', [item.exercise.trim()]).first());
                if (!exercise) {
                    const [id] = await mine('exercises', trx).insert({
                        name: item.exercise.trim().slice(0, 120), muscle: item.muscle, equipment: item.equipment, kind: item.equipment === 'poids_du_corps' ? 'bodyweight' : 'weight',
                        rest_seconds: item.rest_seconds, rep_min: item.rep_min, rep_max: item.rep_max, increment_kg: item.equipment === 'halteres' ? 2 : 2.5,
                        created_at: stamp, updated_at: stamp,
                    });
                    exercise = { id };
                    created.push(item.exercise);
                }
                await mine('routine_exercises', trx).insert({
                    routine_id: routineId, exercise_id: exercise.id, sort: position + 1,
                    sets: Math.min(10, Math.max(1, item.sets)), rep_min: item.rep_min, rep_max: item.rep_max,
                    rest_seconds: item.rest_seconds, superset: item.superset ? item.superset.slice(0, 2) : null,
                });
            }
        });
        track(`Séance type créée : ${name}`);
        return `Séance type « ${name} » enregistrée avec ${exercises.length} exercices.${created.length ? ` Nouveaux exercices créés : ${created.join(', ')}.` : ''}`;
    },
});

// ---------- Open exercise database (free-exercise-db, public domain) ----------

type DbExercise = { id: string; name: string; level: string; equipment: string | null; primaryMuscles: string[]; category: string; instructions: string[] };
let exerciseDb: Promise<DbExercise[]> | null = null;
const EXERCISE_DB_URL = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';

function loadExerciseDb(): Promise<DbExercise[]> {
    exerciseDb ??= fetch(EXERCISE_DB_URL).then(async (res) => {
        if (!res.ok) throw new Error(`free-exercise-db : HTTP ${res.status}`);
        return (await res.json()) as DbExercise[];
    }).catch((error) => { exerciseDb = null; throw error; });
    return exerciseDb;
}

const searchExerciseDatabase = betaTool({
    name: 'search_exercise_database',
    description: 'Cherche dans une base libre de 800 exercices (noms en anglais) : identifiant (pour la photo), niveau, matériel, muscles, instructions. À utiliser pour trouver une variante ou une progression (ex. "assisted pull", "goblet squat", "incline push-up") avant create_exercise.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            query: { type: 'string', description: 'Mots-clés en anglais, par exemple "pull up assisted".' },
            level: { type: 'string', enum: ['any', 'beginner', 'intermediate', 'expert'], description: 'Filtrer par niveau, ou any.' },
        },
        required: ['query', 'level'],
        additionalProperties: false,
    },
    run: async ({ query, level }) => {
        let list: DbExercise[];
        try { list = await loadExerciseDb(); } catch { return "Base d'exercices indisponible pour le moment."; }
        const words = query.toLowerCase().split(/[\s_-]+/).filter(Boolean);
        const found = list
            .filter((e) => level === 'any' || e.level === level)
            .map((e) => ({ e, score: words.filter((w) => `${e.name} ${e.id} ${e.primaryMuscles.join(' ')}`.toLowerCase().includes(w)).length }))
            .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
        track(`Base d'exercices consultée : ${query}`);
        if (!found.length) return "Aucun résultat : essaie d'autres mots-clés en anglais.";
        return found.map(({ e }) => `- id=${e.id} · ${e.name} · niveau ${e.level} · matériel ${e.equipment ?? 'aucun'} · muscles ${e.primaryMuscles.join(', ')} · ${e.instructions.slice(0, 2).join(' ').slice(0, 220)}`).join('\n');
    },
});

const createExercise = betaTool({
    name: 'create_exercise',
    description: "Ajoute un exercice à l'application (ou met à jour celui qui porte ce nom), avec ses consignes en français et sa photo (id trouvé avec search_exercise_database). Vérifie d'abord la liste des exercices disponibles pour éviter les doublons.",
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Nom en français, court.' },
            muscle: { type: 'string', enum: muscleKeys },
            equipment: { type: 'string', enum: equipmentKeys },
            kind: { type: 'string', enum: ['weight', 'bodyweight', 'assisted', 'time', 'cardio'], description: 'weight = charge × reps ; bodyweight = poids du corps + lest ; assisted = aide en kg (élastique, machine) ; time = secondes ; cardio = distance (km), durée (minutes, dans rep_min/rep_max) et fréquence cardiaque.' },
            level: { type: 'string', enum: ['debutant', 'intermediaire', 'avance'] },
            rep_min: { type: 'integer' },
            rep_max: { type: 'integer' },
            rest_seconds: { type: 'integer' },
            howto: { type: 'string', description: '2 ou 3 consignes clés en français, et comment le rendre plus facile ou plus dur.' },
            image_id: { type: ['string', 'null'], description: 'id exact donné par search_exercise_database, ou null.' },
        },
        required: ['name', 'muscle', 'equipment', 'kind', 'level', 'rep_min', 'rep_max', 'rest_seconds', 'howto', 'image_id'],
        additionalProperties: false,
    },
    run: async (input) => {
        const existing = await mine('exercises').whereRaw('lower(name) = lower(?)', [input.name.trim()]).first('id');
        let image_key: string | null = null;
        if (input.image_id) {
            try { image_key = (await loadExerciseDb()).find((e) => e.id === input.image_id)?.id ?? null; } catch { image_key = null; }
        }
        const values = {
            muscle: input.muscle, equipment: input.equipment, kind: input.kind, level: input.level,
            rep_min: input.rep_min, rep_max: input.rep_max, rest_seconds: input.rest_seconds, howto: input.howto.slice(0, 1000),
            increment_kg: input.kind === 'weight' ? (input.equipment === 'halteres' ? 2 : 2.5) : 0, image_key, updated_at: now(),
        };
        if (existing) await mine('exercises').where('id', existing.id).update(values);
        else await mine('exercises').insert({ name: input.name.trim().slice(0, 120), ...values, created_at: now() });
        track(`Exercice ${existing ? 'mis à jour' : 'ajouté'} : ${input.name}`);
        return `Exercice « ${input.name} » ${existing ? 'mis à jour' : 'créé'}${image_key ? ' avec photo' : input.image_id ? ' (photo introuvable : id inconnu)' : ''}.`;
    },
});

const replaceInRoutines = betaTool({
    name: 'replace_exercise_in_routines',
    description: "Remplace un exercice par un autre dans toutes les séances types (même nombre de séries, fourchette et repos de l'exercice de remplacement). Les deux exercices doivent exister dans l'application.",
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            from: { type: 'string', description: 'Exercice à remplacer.' },
            to: { type: 'string', description: 'Exercice de remplacement.' },
        },
        required: ['from', 'to'],
        additionalProperties: false,
    },
    run: async ({ from, to }) => {
        const a = await findExercise(from);
        const b = await findExercise(to);
        if (!a || !b) return `Exercice introuvable : ${!a ? from : to}. Crée-le d'abord avec create_exercise.`;
        const count = await mine('routine_exercises').where('exercise_id', a.id).update({ exercise_id: b.id, rep_min: null, rep_max: null, rest_seconds: null });
        if (count) track(`${a.name} remplacé par ${b.name}`);
        return count ? `${a.name} remplacé par ${b.name} dans ${count} séance(s) type.` : `${a.name} n'est dans aucune séance type.`;
    },
});

// ---------- Cleanup: asked by the coach, run only after the user clicks "Confirmer" in the chat ----------

const KIND_LABELS: Record<CoachActionKind, string> = {
    archive_routines: 'Archiver des séances types',
    delete_routines: 'Supprimer définitivement des séances types',
    archive_workouts: 'Archiver des séances de l\'historique',
    delete_workouts: 'Supprimer définitivement des séances de l\'historique',
    fresh_start: 'Nouveau départ : archiver toutes les séances types et tout l\'historique',
    reset_profile: 'Effacer le profil connu du coach',
    log_workout: 'Ajouter une séance à l\'historique',
};

export async function actionsOf(ids: number[]): Promise<CoachAction[]> {
    if (!ids.length) return [];
    const rows: Row[] = await mine('coach_actions').whereIn('id', ids).orderBy('id');
    return rows.map((row) => ({ id: row.id, summary: row.summary, status: row.status, result: row.result, danger: DESTRUCTIVE.includes(row.kind), added: row.kind === 'log_workout',
        title: DESTRUCTIVE.includes(row.kind) ? 'Suppression définitive' : row.kind === 'log_workout' ? 'Ajout à l\'historique' : 'Archivage (réversible)' }));
}

async function routineIdsFor(names: string[], archived: boolean): Promise<Row[]> {
    const query = mine('routines').select('id', 'name');
    if (archived) query.whereNotNull('archived_at'); else query.whereNull('archived_at');
    const rows: Row[] = await query;
    if (names.includes('*')) return rows;
    const wanted = names.map((n) => n.trim().toLowerCase());
    return rows.filter((r) => wanted.includes(String(r.name).toLowerCase()));
}

const requestCleanup = betaTool({
    name: 'request_cleanup',
    description: 'Prépare un archivage ou une suppression (séances types, historique, profil). Rien n\'est exécuté : une carte « Confirmer / Annuler » s\'affiche sous ta réponse et l\'utilisateur décide. L\'archivage est réversible, la suppression non.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: {
            action: { type: 'string', enum: ['archive_routines', 'delete_routines', 'archive_workouts', 'delete_workouts', 'fresh_start', 'reset_profile'] },
            routines: { type: 'array', items: { type: 'string' }, description: 'Noms des séances types visées, ["*"] pour toutes, [] si non concerné.' },
            workouts: { type: 'string', enum: ['none', 'all', 'before_date'], description: 'Séances de l\'historique visées.' },
            before_date: { type: ['string', 'null'], description: 'AAAA-MM-JJ quand workouts = before_date, sinon null.' },
        },
        required: ['action', 'routines', 'workouts', 'before_date'],
        additionalProperties: false,
    },
    run: async ({ action, routines, workouts, before_date }) => {
        const kind = action as CoachActionKind;
        let payload: { routineIds?: number[]; workoutIds?: number[] } = {};
        let detail = '';
        if (kind === 'archive_routines' || kind === 'delete_routines') {
            const found = await routineIdsFor(routines, false);
            if (kind === 'delete_routines') found.push(...await routineIdsFor(routines, true));
            if (!found.length) return 'Aucune séance type ne correspond. Vérifie les noms (liste dans les données).';
            payload = { routineIds: found.map((r) => r.id) };
            detail = found.map((r) => r.name).join(', ');
        } else if (kind === 'archive_workouts' || kind === 'delete_workouts') {
            if (workouts === 'none') return 'Indique quelles séances de l\'historique (all ou before_date).';
            if (workouts === 'before_date' && !/^\d{4}-\d{2}-\d{2}$/.test(before_date ?? '')) return 'before_date doit être au format AAAA-MM-JJ.';
            const query = mine('workouts').whereNotNull('ended_at');
            if (kind === 'archive_workouts') query.whereNull('archived_at');
            if (workouts === 'before_date') query.where('started_at', '<', `${before_date} 00:00:00`);
            const ids: number[] = (await query.pluck('id')).map(Number);
            if (!ids.length) return 'Aucune séance de l\'historique ne correspond.';
            payload = { workoutIds: ids };
            detail = `${ids.length} séance(s)${workouts === 'before_date' ? ` avant le ${before_date}` : ''}`;
        } else if (kind === 'fresh_start') {
            const r = Number((await mine('routines').whereNull('archived_at').count({ n: '*' }).first())?.n ?? 0);
            const w = Number((await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').count({ n: '*' }).first())?.n ?? 0);
            detail = `${r} séance(s) type et ${w} séance(s) d'historique, restaurables`;
        } else if (kind === 'reset_profile') {
            const n = Number((await mine('coach_profile').count({ n: '*' }).first())?.n ?? 0);
            detail = `${n} information(s)`;
        }
        const summary = `${KIND_LABELS[kind]} : ${detail}.`;
        const [id] = await mine('coach_actions').insert({ kind, payload: JSON.stringify(payload), summary, status: 'pending', created_at: now() });
        events.getStore()?.actions.push(Number(id));
        track('Confirmation demandée');
        return `Carte de confirmation affichée sous ta réponse : « ${summary} ». Rien n'est encore fait : dis à l'utilisateur de cliquer sur « Confirmer » s'il est d'accord.`;
    },
});

const logPastWorkoutTool = betaTool({
    name: 'log_past_workout',
    description: 'Prépare l\'ajout à l\'historique d\'une séance déjà faite sans l\'application (oubliée, notée sur papier). Une séance par appel. Rien n\'est enregistré : une carte « Confirmer / Annuler » s\'affiche sous ta réponse avec le détail de chaque série, et l\'utilisateur décide.',
    strict: false,
    inputSchema: {
        type: 'object',
        properties: {
            name: { type: 'string', description: 'Nom de la séance : Pull, Full Body A, Cardio…' },
            date: { type: 'string', description: 'Jour de la séance, AAAA-MM-JJ (déduis-le de la date du jour pour « jeudi », « hier »).' },
            start: { type: 'string', description: 'Heure de début HH:MM ; l\'heure habituelle de ses séances si elle n\'est pas donnée.' },
            minutes: { type: 'integer', description: 'Durée totale en minutes, estimée si elle n\'est pas donnée.' },
            notes: { type: 'string', description: 'Note de la séance (ressenti, essais ratés), ou chaîne vide.' },
            exercises: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        exercise: { type: 'string', description: 'Reprends exactement un nom d\'exercice existant quand il convient.' },
                        muscle: { type: 'string', enum: muscleKeys, description: 'Muscle principal (sert si l\'exercice est nouveau).' },
                        kind: { type: 'string', enum: ['weight', 'bodyweight', 'assisted', 'time', 'cardio'], description: 'weight : weight = charge en kg, reps = répétitions. bodyweight : weight = lest (0 sans lest). assisted : weight = aide en kg. time : reps = secondes. cardio : weight = distance en km (null si inconnue), reps = minutes.' },
                        sets: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    weight: { type: ['number', 'null'] },
                                    reps: { type: ['integer', 'null'], description: 'Répétitions réussies ; un essai raté sans aucune répétition : 0.' },
                                    rpe: { type: ['number', 'null'] },
                                    warmup: { type: 'boolean' },
                                },
                                required: ['weight', 'reps', 'rpe', 'warmup'],
                                additionalProperties: false,
                            },
                        },
                    },
                    required: ['exercise', 'muscle', 'kind', 'sets'],
                    additionalProperties: false,
                },
            },
        },
        required: ['name', 'date', 'start', 'minutes', 'notes', 'exercises'],
        additionalProperties: false,
    },
    run: async (input) => {
        const workout = normalizePastWorkout(input);
        if (typeof workout === 'string') return `Rien de préparé : ${workout}`;
        const problem = pastWorkoutProblem(workout);
        if (problem) return `Rien de préparé : ${problem}`;
        const summary = describePastWorkout(workout);
        const [id] = await mine('coach_actions').insert({ kind: 'log_workout', payload: JSON.stringify({ workout }), summary, status: 'pending', created_at: now() });
        events.getStore()?.actions.push(Number(id));
        track('Confirmation demandée');
        return `Carte de confirmation affichée sous ta réponse : « ${summary} ». Rien n'est encore enregistré : dis à l'utilisateur de vérifier les séries et de cliquer sur « Confirmer ».`;
    },
});

const restoreRoutinesTool = betaTool({
    name: 'restore_routines',
    description: 'Remet des séances types archivées dans la rotation (réversible, sans confirmation). ["*"] pour toutes.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: { routines: { type: 'array', items: { type: 'string' } } },
        required: ['routines'],
        additionalProperties: false,
    },
    run: async ({ routines }) => {
        const found = await routineIdsFor(routines, true);
        if (!found.length) return 'Aucune séance type archivée ne correspond.';
        await restoreRoutines(found.map((r) => r.id));
        track(`Restaurées : ${found.map((r) => r.name).join(', ')}`);
        return `Restaurées dans la rotation : ${found.map((r) => r.name).join(', ')}.`;
    },
});

// ---------- Adapting the workout in progress ----------

async function liveItem(exercise: string) {
    const live = (await sessionState()).active;
    if (!live) return { live: null, item: null };
    const wanted = exercise.trim().toLowerCase();
    const item = live.exercises.find((x: any) => x.name.toLowerCase() === wanted) ?? live.exercises.find((x: any) => x.name.toLowerCase().includes(wanted));
    return { live, item };
}

const replaceInWorkout = betaTool({
    name: 'replace_in_current_workout',
    description: 'Remplace un exercice de la séance en cours par un autre (douleur, machine prise). Les séries déjà faites restent sur l\'ancien exercice.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string', description: 'Exercice existant dans l\'application.' } },
        required: ['from', 'to'],
        additionalProperties: false,
    },
    run: async ({ from, to }) => {
        const { live, item } = await liveItem(from);
        if (!live) return 'Aucune séance en cours.';
        if (!item) return `« ${from} » n'est pas dans la séance en cours.`;
        const target = await findExercise(to);
        if (!target) return `Exercice introuvable : « ${to} ». Crée-le d'abord avec create_exercise.`;
        await replaceExercise(live.id, item.order, target.id);
        track(`Séance en cours : ${item.name} → ${target.name}`);
        return `${item.name} remplacé par ${target.name} dans la séance en cours.`;
    },
});

const addToWorkout = betaTool({
    name: 'add_to_current_workout',
    description: 'Ajoute un exercice à la fin de la séance en cours.',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: { exercise: { type: 'string', description: 'Exercice existant dans l\'application.' } },
        required: ['exercise'],
        additionalProperties: false,
    },
    run: async ({ exercise }) => {
        const live = await activeWorkout();
        if (!live) return 'Aucune séance en cours.';
        const target = await findExercise(exercise);
        if (!target) return `Exercice introuvable : « ${exercise} ».`;
        await addExercise(live.id, target.id);
        track(`Séance en cours : + ${target.name}`);
        return `${target.name} ajouté à la séance en cours.`;
    },
});

const removeFromWorkout = betaTool({
    name: 'remove_from_current_workout',
    description: 'Retire de la séance en cours un exercice pas encore commencé (aucune série faite).',
    strict: true,
    inputSchema: {
        type: 'object',
        properties: { exercise: { type: 'string' } },
        required: ['exercise'],
        additionalProperties: false,
    },
    run: async ({ exercise }) => {
        const { live, item } = await liveItem(exercise);
        if (!live) return 'Aucune séance en cours.';
        if (!item) return `« ${exercise} » n'est pas dans la séance en cours.`;
        try { await removeExercise(live.id, item.order); } catch (error) { return `Impossible : ${(error as Error).message}.`; }
        track(`Séance en cours : − ${item.name}`);
        return `${item.name} retiré de la séance en cours.`;
    },
});

function textOf(message: Anthropic.Beta.BetaMessage): string {
    if (message.stop_reason === 'refusal') return 'Je ne peux pas répondre à cette demande. Reformule-la, ou parle-en à un professionnel de santé si c\'est une question médicale.';
    const text = message.content.filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text').map((block) => block.text).join('\n\n').trim();
    if (message.stop_reason === 'max_tokens') return `${text}\n\n(Réponse coupée : elle était trop longue.)`;
    return text || '(pas de réponse)';
}

export type CoachAction = { id: number; summary: string; status: string; result: string | null; danger: boolean; added: boolean; title: string };
export type CoachReply = { answer: string; events: string[]; actions: CoachAction[] };

/** A message to send to the coach as soon as the chat opens (end of the onboarding): kept until then. */
export async function setFirstAsk(text: string): Promise<void> {
    await db('user_settings').insert({ user_id: uid(), key: 'coach_first_ask', value: text.slice(0, 2000) }).onConflict(['user_id', 'key']).merge();
}

/** Takes the pending first message (once: it is removed). */
export async function takeFirstAsk(): Promise<string | null> {
    const row = await db('user_settings').where({ user_id: uid(), key: 'coach_first_ask' }).first('value');
    if (!row) return null;
    await db('user_settings').where({ user_id: uid(), key: 'coach_first_ask' }).delete();
    return row.value || null;
}

/** Sends a message to the coach; the conversation is kept in the database. */
export async function askCoach(userText: string): Promise<CoachReply> {
    const ctx = { events: [] as string[], actions: [] as number[] };
    return events.run(ctx, async () => {
        const answer = await runCoach(userText);
        const stamp = now();
        await mine('coach_messages').insert({ role: 'user', content: userText.trim().slice(0, 4000), created_at: stamp });
        const [messageId] = await mine('coach_messages').insert({ role: 'assistant', content: answer, events: ctx.events.length ? JSON.stringify(ctx.events) : null, created_at: stamp });
        if (ctx.actions.length) await mine('coach_actions').whereIn('id', ctx.actions).update({ message_id: messageId });
        return { answer, events: ctx.events, actions: await actionsOf(ctx.actions) };
    });
}

async function runCoach(userText: string): Promise<string> {
    const text = userText.trim().slice(0, 2000);
    if (!text) throw new Error('Message vide');
    await assertAiAllowed('chat');
    // The last 20 messages only: enough context, and a bounded cost per message.
    const history: Row[] = await mine('coach_messages').orderBy('id', 'desc').limit(20);
    const messages: Anthropic.Beta.BetaMessageParam[] = history.reverse().map((row) => ({ role: row.role, content: row.content }));
    // The conversation must start with a user turn.
    while (messages.length && messages[0].role !== 'user') messages.shift();
    messages.push({ role: 'user', content: text });

    const runner = anthropic().beta.messages.toolRunner({
        model: MODEL,
        max_tokens: 8000,
        ...FALLBACK,
        output_config: { effort: 'high' },
        system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: `# Données d'entraînement\n${await trainingSnapshot()}` },
        ],
        tools: [getExerciseHistory, updateProfile, createRoutine, searchExerciseDatabase, createExercise, replaceInRoutines, requestCleanup, logPastWorkoutTool, restoreRoutinesTool, replaceInWorkout, addToWorkout, removeFromWorkout],
        // Tool calls per message are capped: each round trip costs a request.
        max_iterations: 8,
        messages,
    });
    let final: Anthropic.Beta.BetaMessage | null = null;
    for await (const message of runner) {
        await recordAiUsage('chat', message.usage);
        final = message;
    }
    return final ? textOf(final) : '(pas de réponse)';
}

/** One answer in a JSON shape (structured output), with the training data as context. Used by the nutrition helpers. */
export async function structuredAnswer(kind: AiKind, request: string, schema: Record<string, unknown>, maxTokens = 6000): Promise<unknown> {
    await assertAiAllowed(kind);
    const message = await anthropic().beta.messages.create({
        model: MODEL,
        max_tokens: maxTokens,
        ...FALLBACK,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
        system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: `# Données d'entraînement
${await trainingSnapshot()}` },
        ],
        messages: [{ role: 'user', content: request }],
    });
    await recordAiUsage(kind, message.usage);
    try { return JSON.parse(textOf(message)); } catch { throw new Error('Le coach a renvoyé une réponse illisible.'); }
}

/**
 * An answer in a JSON shape after the model used tools (to look things up): its own short system prompt, no training
 * data. The round trips count as one request of `kind`, with all their tokens.
 */
export async function toolAnswer(kind: AiKind, system: string, request: string | unknown[], tools: any[], schema: Record<string, unknown>, maxTokens = 4000, maxIterations = 6, effort: 'medium' | 'high' = 'medium'): Promise<unknown> {
    await assertAiAllowed(kind);
    const runner = anthropic().beta.messages.toolRunner({
        model: MODEL,
        max_tokens: maxTokens,
        ...FALLBACK,
        output_config: { effort, format: { type: 'json_schema', schema } },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools,
        max_iterations: maxIterations,
        messages: [{ role: 'user', content: request }],
    } as any);
    const total = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    let final: Anthropic.Beta.BetaMessage | null = null;
    for await (const message of runner) {
        for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += Number((message.usage as any)?.[key] ?? 0);
        final = message;
    }
    await recordAiUsage(kind, total);
    try { return JSON.parse(final ? textOf(final) : ''); } catch { throw new Error('L\'IA a renvoyé une réponse illisible.'); }
}

/** One structured review (see src/review.ts): the model can only answer in that JSON shape. */
async function structuredReview(kind: 'review' | 'weekly', request: string): Promise<string> {
    await assertAiAllowed(kind);
    const message = await anthropic().beta.messages.create({
        model: MODEL,
        max_tokens: 4000,
        ...FALLBACK,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: REVIEW_SCHEMA as unknown as Record<string, unknown> } },
        system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: `# Données d'entraînement\n${await trainingSnapshot()}` },
        ],
        messages: [{ role: 'user', content: request }],
    });
    await recordAiUsage(kind, message.usage);
    const answer = textOf(message);
    if (!parseReview(answer)) throw new Error('Le coach a renvoyé un bilan illisible.');
    return answer;
}

/** Short review of a finished workout, stored on the workout (structured JSON). */
export async function reviewWorkout(workoutId: number): Promise<string> {
    const workout = await mine('workouts').where('id', workoutId).first();
    if (!workout) throw new Error('Séance introuvable');
    const summary = await structuredReview('review', `Fais le bilan de ma séance du ${shortDate(workout.started_at)} (« ${workout.name ?? 'Séance'} », la plus récente des données). Verdict par rapport aux séances précédentes, 2 à 4 exercices marquants avec les chiffres (progrès, stable ou recul), un point d'attention s'il y en a un vrai, et les charges à viser la prochaine fois pour les exercices principaux. Phrases courtes, pas de point d'exclamation. « sessions » reste vide.`);
    await mine('workouts').where('id', workoutId).update({ ai_summary: summary });
    return summary;
}

/** Review of a week (from Monday `start` to the next Monday `end`, YYYY-MM-DD) and plan for the next one (structured JSON). */
export async function writeWeeklyReview(start: string, end: string): Promise<string> {
    return structuredReview('weekly', `Fais le bilan de ma semaine du ${start} au ${end} (exclu). Verdict de la semaine (séances faites par rapport à ma rotation, volume, régularité) en une phrase honnête ; 2 à 4 faits marquants avec les chiffres (records, exercices qui stagnent, muscles en manque de séries) ; un point d'attention s'il y en a un vrai (fatigue, déséquilibre) ; dans « sessions », les séances à faire la semaine prochaine dans l'ordre de ma rotation ; dans « next », les charges à viser sur 2 ou 3 exercices clés. Phrases courtes, pas de point d'exclamation.`);
}

export async function resetConversation(): Promise<void> {
    await mine('coach_messages').delete();
}
