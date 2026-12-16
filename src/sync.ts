// Delta sync with the iPhone app (POST /api/ios/sync, see docs/api-ios.md). One request: the phone sends what changed on
// it since its last sync, the server applies it and answers with what changed on the server since the phone's cursor.
//
// - Rows are matched by uuid. The newest modification (`updated_at`) wins; the server decides and sends its version back
//   when it keeps it.
// - An exercise or a routine unknown to the server but of the same name as one of its own is merged with it (the server's
//   uuid stays, the phone adopts it). At the first sync (no cursor), a workout starting at the same second, a measurement
//   of the same day, a food entry of the same day, label, calories and meal, an own food of the same name are merged too
//   (the server takes the phone's uuid). A merged row keeps the server's version: the site is the reference.
// - The answer holds every row changed since the cursor, the ones just sent included (as stored by the server).
// - A workout in progress on the site is not sent; archived workouts are sent as deleted (they leave the stats).
// - Water and settings stay on the phone.
//
// The bookkeeping (uuid, updated_at, sync_rev, sync_deletions) is done by SQLite triggers (migration 0026).
import { transaction } from '@navette-js/database';
import { uid } from './context.ts';
import { db, mine } from './database.ts';
import { deleteRoutines, deleteWorkouts } from './cleanup.ts';
import { searchable } from './foods.ts';
import { e1rm, now } from './gym.ts';
import { photos } from './photos.ts';
import { Meal } from './enums.ts';

type Row = Record<string, any>;
/** The body measurements in cm, besides the waist (migration 0027). */
const MEASUREMENTS = ['neck_cm', 'shoulders_cm', 'chest_cm', 'arm_cm', 'forearm_cm', 'hips_cm', 'thigh_cm', 'calf_cm'] as const;
type Kind = 'exercise' | 'routine' | 'workout' | 'body_metric' | 'food_entry' | 'my_food';
const TABLE: Record<Kind, 'exercises' | 'routines' | 'workouts' | 'body_metrics' | 'food_entries' | 'my_foods'> = {
    exercise: 'exercises', routine: 'routines', workout: 'workouts', body_metric: 'body_metrics', food_entry: 'food_entries', my_food: 'my_foods',
};
const KINDS = Object.keys(TABLE) as Kind[];
export const SET_TYPES = ['normal', 'warmup', 'drop', 'failure'] as const;

/** Most rows of each kind accepted in one request. */
const MAX = { exercises: 2000, routines: 500, workouts: 5000, body_metrics: 10000, food_entries: 50000, my_foods: 5000, deleted: 50000 } as const;

// ---------- Values ----------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidOf = (value: unknown): string | null => (typeof value === 'string' && UUID_RE.test(value.trim()) ? value.trim().toLowerCase() : null);

/**
 * A date sent by the phone (ISO 8601, with or without fractional seconds, with or without a time zone: none means UTC) or
 * read from the database (`YYYY-MM-DD HH:MM:SS[.SSS]`, UTC), as milliseconds.
 */
export function parseTime(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(value.trim());
    if (!match) return null;
    const zone = !match[3] || match[3].toUpperCase() === 'Z' ? 'Z' : match[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
    const time = Date.parse(`${match[1]}T${match[2]}${zone}`);
    return Number.isFinite(time) ? time : null;
}

/** Database values (UTC): to the second for the dates of the app, to the millisecond for `updated_at`. */
const dbTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const dbStamp = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');
/** A date for the phone: ISO 8601 in UTC, to the second (`2026-12-15T18:04:05Z`). */
export const isoTime = (value: unknown): string | null => {
    const time = typeof value === 'number' ? value : parseTime(value);
    return time === null ? null : `${new Date(time).toISOString().slice(0, 19)}Z`;
};

const finite = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};
const int = (value: unknown, min: number, max: number): number | null => { const n = finite(value); return n === null ? null : Math.min(max, Math.max(min, Math.round(n))); };
const real = (value: unknown, min: number, max: number): number | null => { const n = finite(value); return n === null ? null : Math.min(max, Math.max(min, n)); };
const text = (value: unknown, max: number): string | null => (value === null || value === undefined ? null : String(value).slice(0, max));
const label = (value: unknown, max: number): string | null => { const t = String(value ?? '').trim().slice(0, max); return t || null; };
const day = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) ? value : null);
const bool = (value: unknown) => value === true || value === 1 || value === '1';
const nameKey = (value: unknown) => String(value ?? '').trim().toLocaleLowerCase('fr');

/** The modification date sent by the phone; missing or in the future: now. */
function clientTime(value: unknown): number {
    const time = parseTime(value);
    return time === null || time > Date.now() + 60_000 ? Date.now() : time;
}

/** `r<revision>`: an opaque string for the phone. Anything else (a cursor of an older server) is not recognized. */
const cursorOf = (rev: number) => `r${rev}`;
function revOf(cursor: unknown): number | null {
    const match = typeof cursor === 'string' ? /^r(\d{1,15})$/.exec(cursor) : null;
    return match ? Number(match[1]) : null;
}

async function clock(): Promise<number> {
    return Number((await db('sync_clock').where('id', 1).first('rev'))?.rev ?? 0);
}

const insertedId = (result: unknown) => { const [id] = result as any[]; return Number(typeof id === 'object' ? id.id : id); };

async function inChunks<T>(ids: number[], fn: (chunk: number[]) => Promise<T[]>): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += 500) out.push(...await fn(ids.slice(i, i + 500)));
    return out;
}

// ---------- The request ----------

export type SyncRequest = {
    since?: unknown;
    exercises?: unknown; routines?: unknown; workouts?: unknown; body_metrics?: unknown; food_entries?: unknown; my_foods?: unknown; deleted?: unknown;
};
export type Rejected = { kind: Kind; uuid: string | null; reason: string };
export type SyncResponse = {
    cursor: string | null;
    reset?: true;
    exercises: Row[]; routines: Row[]; workouts: Row[]; body_metrics: Row[]; food_entries: Row[]; my_foods: Row[];
    deleted: { kind: Kind; uuid: string }[];
    rejected: Rejected[];
};

const list = (value: unknown, max: number): Row[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object').slice(0, max) : []);

/** What one request changes: the rows the server keeps and must send back even without a new revision, and the refusals. */
class Push {
    first: boolean;
    /** Rows matched by name or kept by the server: sent back whatever their revision. */
    forced = new Map<Kind, Set<number>>(KINDS.map((kind) => [kind, new Set<number>()]));
    rejected: Rejected[] = [];
    /** Uuid sent by the phone → id on the server (an exercise merged by name keeps the server's uuid). */
    exerciseIds = new Map<string, number>();
    routineIds = new Map<string, number>();
    /** Server rows already matched in this request (a row is matched once). */
    claimed = new Map<Kind, Set<number>>(KINDS.map((kind) => [kind, new Set<number>()]));
    /** Uuids sent in this request, per kind: their server rows are matched by uuid, never by name. */
    sent = new Map<Kind, Set<string>>(KINDS.map((kind) => [kind, new Set<string>()]));
    /** The account's rows of each kind as they were before the request, read once for the merges. */
    private cache = new Map<Kind, Row[]>();

    constructor(first: boolean) { this.first = first; }
    force(kind: Kind, id: number) { this.forced.get(kind)!.add(id); }
    reject(kind: Kind, uuid: unknown, reason: string) { this.rejected.push({ kind, uuid: uuidOf(uuid) ?? (typeof uuid === 'string' ? uuid.slice(0, 64) : null), reason }); }

    async rows(kind: Kind): Promise<Row[]> {
        if (!this.cache.has(kind)) this.cache.set(kind, await mine(TABLE[kind]).select());
        return this.cache.get(kind)!;
    }

    /** A server row not matched yet and whose uuid the phone does not send: a candidate for a merge. */
    candidate(kind: Kind, row: Row): boolean {
        return !this.claimed.get(kind)!.has(row.id) && !this.sent.get(kind)!.has(String(row.uuid));
    }
}

/** The server row of a uuid; the first sync, else a row that is the same thing for the phone (see the top of the file). */
async function match(push: Push, kind: Kind, uuid: string, same: ((row: Row) => boolean) | null): Promise<{ row: Row | null; merged: boolean }> {
    const row = await mine(TABLE[kind]).where('uuid', uuid).first();
    if (row) { push.claimed.get(kind)!.add(row.id); return { row, merged: false }; }
    if (!same) return { row: null, merged: false };
    const found = (await push.rows(kind)).find((candidate) => push.candidate(kind, candidate) && same(candidate)) ?? null;
    if (found) push.claimed.get(kind)!.add(found.id);
    return { row: found, merged: Boolean(found) };
}

/**
 * The server adopts the phone's uuid for a row merged at the first sync (a new revision, same modification date); the
 * old uuid is noted as deleted, for another device that would know it.
 */
async function adoptUuid(kind: Kind, row: Row, uuid: string): Promise<void> {
    if (row.uuid === uuid) return;
    await mine(TABLE[kind]).where('id', row.id).update({ uuid });
    const rev = Number((await mine(TABLE[kind]).where('id', row.id).first('sync_rev'))?.sync_rev ?? 0);
    if (row.uuid) await db('sync_deletions').insert({ user_id: uid(), kind, uuid: row.uuid, deleted_at: dbStamp(Date.now()), rev });
    row.uuid = uuid;
}

const serverTime = (row: Row) => parseTime(row.updated_at) ?? 0;

// ---------- Applying what the phone sends ----------

async function pushExercise(push: Push, x: Row): Promise<void> {
    const uuid = uuidOf(x.uuid);
    const name = label(x.name, 120);
    if (!uuid || !name) { push.reject('exercise', x.uuid, 'uuid ou nom manquant'); return; }
    const { row, merged } = await match(push, 'exercise', uuid, (candidate) => nameKey(candidate.name) === nameKey(name));
    const time = clientTime(x.updated_at);
    const values = (base: Row | null) => ({
        name,
        muscle: label(x.muscle, 40) ?? base?.muscle ?? 'autre',
        equipment: label(x.equipment, 40) ?? base?.equipment ?? 'autre',
        kind: label(x.kind, 40) ?? base?.kind ?? 'weight',
        level: label(x.level, 40) ?? base?.level ?? 'debutant',
        rest_seconds: int(x.rest_seconds, 0, 3600) ?? base?.rest_seconds ?? 120,
        rep_min: int(x.rep_min, 0, 1000) ?? base?.rep_min ?? 8,
        rep_max: int(x.rep_max, 0, 1000) ?? base?.rep_max ?? 12,
        increment_kg: real(x.increment_kg, 0, 100) ?? base?.increment_kg ?? 2.5,
        notes: text(x.notes, 2000),
        // Like the phone: a missing how-to or photo keeps the one already there.
        howto: text(x.howto, 4000) ?? base?.howto ?? null,
        image_key: text(x.image_key, 200) ?? base?.image_key ?? null,
        is_archived: bool(x.is_archived),
    });
    if (!row) {
        const id = insertedId(await mine('exercises').insert({ ...values(null), uuid, created_at: now(), updated_at: dbStamp(time) }));
        push.exerciseIds.set(uuid, id);
        return;
    }
    push.exerciseIds.set(uuid, row.id);
    if (!merged && time > serverTime(row)) await mine('exercises').where('id', row.id).update({ ...values(row), updated_at: dbStamp(time) });
    else push.force('exercise', row.id);
}

/** Id of an exercise the phone refers to: sent in this request, or already on the server. */
async function exerciseId(push: Push, value: unknown): Promise<number | null> {
    const uuid = uuidOf(value);
    if (!uuid) return null;
    if (push.exerciseIds.has(uuid)) return push.exerciseIds.get(uuid)!;
    const row = await mine('exercises').where('uuid', uuid).first('id');
    if (row) push.exerciseIds.set(uuid, row.id);
    return row?.id ?? null;
}

async function pushRoutine(push: Push, r: Row): Promise<void> {
    const uuid = uuidOf(r.uuid);
    const name = label(r.name, 120);
    if (!uuid || !name) { push.reject('routine', r.uuid, 'uuid ou nom manquant'); return; }
    // Every exercise must be known: otherwise the routine is left as it is (nothing is lost on either side).
    const items: Row[] = [];
    for (const [index, item] of list(r.items, 100).entries()) {
        const exercise = await exerciseId(push, item.exercise_uuid);
        if (exercise === null) { push.reject('routine', uuid, 'exercice inconnu'); return; }
        items.push({ ...item, exercise_id: exercise, sort: int(item.sort, 0, 1000) ?? index });
    }
    const { row, merged } = await match(push, 'routine', uuid, (candidate) => nameKey(candidate.name) === nameKey(name));
    const time = clientTime(r.updated_at);
    if (row) {
        push.routineIds.set(uuid, row.id);
        if (merged || time <= serverTime(row)) { push.force('routine', row.id); return; }
    }
    const archived = bool(r.is_archived);
    const values = { name, notes: text(r.notes, 2000), sort: int(r.sort, -100000, 100000) ?? row?.sort ?? 0, archived_at: archived ? (row?.archived_at ?? now()) : null };
    let id: number;
    let notes: Row[] = [];
    if (row) {
        id = row.id;
        await mine('routines').where('id', id).update(values);
        notes = await mine('routine_exercises').where('routine_id', id).orderBy('sort').select('exercise_id', 'notes');
        await mine('routine_exercises').where('routine_id', id).delete();
    } else {
        id = insertedId(await mine('routines').insert({ ...values, uuid, created_at: now(), updated_at: dbStamp(time) }));
        push.routineIds.set(uuid, id);
    }
    items.sort((a, b) => a.sort - b.sort);
    for (const item of items) {
        // The notes of a line (not on the phone) stay with the same exercise.
        const kept = notes.findIndex((line) => line.exercise_id === item.exercise_id);
        const note = kept >= 0 ? notes.splice(kept, 1)[0].notes : null;
        await mine('routine_exercises').insert({
            routine_id: id, exercise_id: item.exercise_id, sort: item.sort, sets: int(item.sets, 1, 50) ?? 3,
            rep_min: int(item.rep_min, 0, 1000), rep_max: int(item.rep_max, 0, 1000), rest_seconds: int(item.rest_seconds, 0, 3600),
            superset: label(item.superset, 20), notes: note,
        });
    }
    // Last: the lines just written touched the routine.
    await mine('routines').where('id', id).update({ updated_at: dbStamp(time) });
}

async function pushWorkout(push: Push, w: Row, kinds: Map<number, string>): Promise<void> {
    const uuid = uuidOf(w.uuid);
    const started = parseTime(w.started_at);
    if (!uuid || started === null || started > Date.now() + 86_400_000) { push.reject('workout', w.uuid, 'uuid ou début manquant'); return; }
    const ended = Math.max(started, parseTime(w.ended_at) ?? started);
    const entries: Row[] = [];
    for (const [index, entry] of list(w.entries, 100).entries()) {
        const exercise = await exerciseId(push, entry.exercise_uuid);
        if (exercise === null) { push.reject('workout', uuid, 'exercice inconnu'); return; }
        entries.push({ ...entry, exercise_id: exercise, position: finite(entry.position) ?? index });
    }
    entries.sort((a, b) => a.position - b.position);
    const startedAt = dbTime(started);
    const { row, merged } = await match(push, 'workout', uuid, push.first ? (candidate) => candidate.started_at === startedAt && candidate.ended_at !== null : null);
    if (row && row.ended_at === null) { push.reject('workout', uuid, 'séance en cours sur le site'); return; }
    if (merged) await adoptUuid('workout', row!, uuid);
    const time = clientTime(w.updated_at);
    if (row && (merged || time <= serverTime(row))) { push.force('workout', row.id); return; }

    const routineUuid = uuidOf(w.routine_uuid);
    let routineId: number | null = null;
    if (routineUuid) routineId = push.routineIds.get(routineUuid) ?? (await mine('routines').where('uuid', routineUuid).first('id'))?.id ?? null;
    const plan = entries.map((entry) => ({
        exercise_id: entry.exercise_id, sets: int(entry.target_sets, 0, 50) ?? (list(entry.sets, 100).length || 3),
        rep_min: int(entry.rep_min, 0, 1000), rep_max: int(entry.rep_max, 0, 1000), rest_seconds: int(entry.rest_seconds, 0, 3600), superset: label(entry.superset, 20),
    }));
    const values = { routine_id: routineId, name: label(w.name, 120) ?? row?.name ?? 'Séance', started_at: startedAt, ended_at: dbTime(ended), notes: text(w.notes, 2000), plan: JSON.stringify(plan) };
    let id: number;
    if (row) {
        id = row.id;
        await mine('workouts').where('id', id).update(values);
    } else {
        id = insertedId(await mine('workouts').insert({ ...values, uuid, created_at: now(), updated_at: dbStamp(time) }));
    }
    const archived = Boolean(row?.archived_at);

    // The sets: updated in place when their uuid is known, so that what the site keeps on them stays.
    const existing: Row[] = await mine('workout_sets').where('workout_id', id).select('id', 'uuid');
    const byUuid = new Map(existing.map((set) => [String(set.uuid), set.id]));
    const kept = new Set<number>();
    for (const [order, entry] of entries.entries()) {
        const cardio = kinds.get(entry.exercise_id) === 'cardio';
        for (const [index, set] of list(entry.sets, 100).sort((a, b) => (finite(a.position) ?? 0) - (finite(b.position) ?? 0)).entries()) {
            const type = SET_TYPES.includes(set.type) ? set.type as string : 'normal';
            const warmup = type === 'warmup';
            const weight = real(set.weight, -500, 1000);
            const reps = int(set.reps, 0, 1000);
            const values = {
                workout_id: id, exercise_id: entry.exercise_id, exercise_order: order, set_number: index + 1,
                weight, reps, rpe: real(set.rpe, 1, 10), heart_rate: int(set.heart_rate, 30, 240), is_warmup: warmup, set_type: type,
                // As when the site logs a set (src/session.ts).
                e1rm: cardio || warmup || weight === null || reps === null ? null : e1rm(weight, reps) || null,
                done_at: dbTime(parseTime(set.done_at) ?? started), is_archived: archived, updated_at: now(),
            };
            let setUuid = uuidOf(set.uuid);
            const known = setUuid ? byUuid.get(setUuid) : undefined;
            if (known !== undefined && !kept.has(known)) {
                await mine('workout_sets').where('id', known).update(values);
                kept.add(known);
                continue;
            }
            // A uuid already used by another set of the account gets a new one.
            if (!setUuid || await mine('workout_sets').where('uuid', setUuid).first('id')) setUuid = null;
            kept.add(insertedId(await mine('workout_sets').insert({ ...values, uuid: setUuid, created_at: now() })));
        }
    }
    const gone = existing.map((set) => set.id).filter((setId) => !kept.has(setId));
    if (gone.length) await inChunks(gone, async (chunk) => { await mine('workout_sets').whereIn('id', chunk).delete(); return []; });
    // Last: the sets just written touched the workout.
    await mine('workouts').where('id', id).update({ updated_at: dbStamp(time) });
    // Archived on the site: the phone gets it back as deleted.
    if (archived) push.force('workout', id);
}

async function pushBodyMetric(push: Push, m: Row): Promise<void> {
    const uuid = uuidOf(m.uuid);
    const date = day(m.date);
    if (!uuid || !date) { push.reject('body_metric', m.uuid, 'uuid ou date manquant'); return; }
    const { row, merged } = await match(push, 'body_metric', uuid, push.first ? (candidate) => candidate.date === date : null);
    if (merged) await adoptUuid('body_metric', row!, uuid);
    const time = clientTime(m.updated_at);
    // An app without measurements sends none: the site keeps its own.
    const sent = m.measurements && typeof m.measurements === 'object' ? m.measurements as Row : null;
    const measurements = sent ? Object.fromEntries(MEASUREMENTS.map((column) => [column, real(sent[column], 0, 300)])) : {};
    const values = { date, weight_kg: real(m.weight_kg, 0, 500), waist_cm: real(m.waist_cm, 0, 500), body_fat: real(m.body_fat, 0, 100), notes: text(m.notes, 2000), ...measurements, updated_at: dbStamp(time) };
    if (!row) await mine('body_metrics').insert({ ...values, uuid, created_at: now() });
    else if (!merged && time > serverTime(row)) await mine('body_metrics').where('id', row.id).update(values);
    else push.force('body_metric', row.id);
}

async function pushFoodEntry(push: Push, f: Row): Promise<void> {
    const uuid = uuidOf(f.uuid);
    const date = day(f.date);
    const name = label(f.label, 120);
    if (!uuid || !date || !name) { push.reject('food_entry', f.uuid, 'uuid, date ou libellé manquant'); return; }
    const meal = Meal.values().includes(f.meal) ? String(f.meal) : null;
    const kcal = int(f.kcal, 0, 5000);
    const { row, merged } = await match(push, 'food_entry', uuid, push.first
        ? (candidate) => candidate.date === date && nameKey(candidate.label) === nameKey(name) && (candidate.kcal ?? null) === kcal && (candidate.meal ?? null) === meal
        : null);
    if (merged) await adoptUuid('food_entry', row!, uuid);
    const time = clientTime(f.updated_at);
    const amount = (value: unknown, max: number) => { const n = real(value, 0, max); return n === null ? null : Math.round(n * 10) / 10; };
    const values = { date, meal, label: name, kcal, protein: amount(f.protein, 400), carbs: amount(f.carbs, 800), fat: amount(f.fat, 400), updated_at: dbStamp(time) };
    if (!row) await mine('food_entries').insert({ ...values, uuid, estimated: false, created_at: dbTime(parseTime(f.created_at) ?? time) });
    else if (!merged && time > serverTime(row)) await mine('food_entries').where('id', row.id).update(values);
    else push.force('food_entry', row.id);
}

async function pushMyFood(push: Push, f: Row): Promise<void> {
    const uuid = uuidOf(f.uuid);
    const name = label(f.name, 120);
    if (!uuid || !name) { push.reject('my_food', f.uuid, 'uuid ou nom manquant'); return; }
    const { row, merged } = await match(push, 'my_food', uuid, push.first ? (candidate) => nameKey(candidate.name) === nameKey(name) : null);
    if (merged) await adoptUuid('my_food', row!, uuid);
    const time = clientTime(f.updated_at);
    const values = { name, search: searchable(name), kcal: real(f.kcal, 0, 1000), protein: real(f.protein, 0, 100), carbs: real(f.carbs, 0, 100), fat: real(f.fat, 0, 100), updated_at: dbStamp(time) };
    if (!row) await mine('my_foods').insert({ ...values, uuid, created_at: now() });
    else if (!merged && time > serverTime(row)) await mine('my_foods').where('id', row.id).update(values);
    else push.force('my_food', row.id);
}

/** A deletion made on the phone. An exercise that has history on the site is archived instead (the history keeps it). */
async function pushDeletion(push: Push, d: Row): Promise<void> {
    const kind = d.kind as Kind;
    const uuid = uuidOf(d.uuid);
    if (!KINDS.includes(kind) || !uuid) return;
    const row = await mine(TABLE[kind]).where('uuid', uuid).first();
    if (!row) return;
    switch (kind) {
        case 'exercise':
            if (await mine('workout_sets').where('exercise_id', row.id).first('id')) {
                await mine('exercises').where('id', row.id).update({ is_archived: true });
                push.force('exercise', row.id);
            } else {
                await mine('routine_exercises').where('exercise_id', row.id).delete();
                await mine('exercises').where('id', row.id).delete();
            }
            break;
        case 'routine': await deleteRoutines([row.id]); break;
        case 'workout':
            if (row.ended_at !== null) await deleteWorkouts([row.id]);
            break;
        case 'body_metric':
            await mine('body_metrics').where('id', row.id).delete();
            if (row.photo) { try { photos.delete(row.photo); } catch { /* already gone */ } }
            break;
        default: await mine(TABLE[kind]).where('id', row.id).delete();
    }
}

// ---------- What the server sends ----------

const exerciseDto = (row: Row) => ({
    uuid: row.uuid, name: row.name, muscle: row.muscle ?? null, equipment: row.equipment ?? null, kind: row.kind ?? null, level: row.level ?? null,
    rest_seconds: int(row.rest_seconds, 0, 1e6), rep_min: int(row.rep_min, 0, 1e6), rep_max: int(row.rep_max, 0, 1e6), increment_kg: finite(row.increment_kg),
    notes: row.notes ?? null, howto: row.howto ?? null, image_key: row.image_key ?? null, is_archived: bool(row.is_archived), updated_at: isoTime(row.updated_at),
});

/** Rows of a kind changed since the revision, plus the forced ones. */
async function changed(kind: Kind, since: number, forced: Set<number>, extra?: (query: any) => void): Promise<Row[]> {
    const query = mine(TABLE[kind]).where('sync_rev', '>', since);
    extra?.(query);
    const rows: Row[] = await query.orderBy('id');
    const have = new Set(rows.map((row) => row.id));
    const missing = [...forced].filter((id) => !have.has(id));
    if (missing.length) rows.push(...await inChunks(missing, (chunk) => { const q = mine(TABLE[kind]).whereIn('id', chunk); extra?.(q); return q; }));
    return rows.filter((row) => uuidOf(row.uuid));
}

async function pull(since: number, push: Push | null): Promise<Omit<SyncResponse, 'cursor' | 'rejected'>> {
    const forced = (kind: Kind) => push?.forced.get(kind) ?? new Set<number>();
    const exercises = await changed('exercise', since, forced('exercise'));
    const exerciseUuids = new Map<number, string>((await mine('exercises').select('id', 'uuid')).map((row: Row) => [row.id, row.uuid]));
    const routineUuids = new Map<number, string>((await mine('routines').select('id', 'uuid')).map((row: Row) => [row.id, row.uuid]));

    const routineRows = await changed('routine', since, forced('routine'));
    const items: Row[] = await inChunks(routineRows.map((row) => row.id), (chunk) => mine('routine_exercises').whereIn('routine_id', chunk).orderBy(['sort', 'id']));
    const routines = routineRows.map((row) => ({
        uuid: row.uuid, name: row.name, notes: row.notes ?? null, sort: int(row.sort, -1e9, 1e9) ?? 0, is_archived: row.archived_at !== null && row.archived_at !== undefined,
        updated_at: isoTime(row.updated_at),
        items: items.filter((item) => item.routine_id === row.id).map((item, index) => ({
            exercise_uuid: exerciseUuids.get(item.exercise_id) ?? null, sort: int(item.sort, -1e9, 1e9) ?? index, sets: int(item.sets, 0, 1e6),
            rep_min: int(item.rep_min, 0, 1e6), rep_max: int(item.rep_max, 0, 1e6), rest_seconds: int(item.rest_seconds, 0, 1e6), superset: item.superset || null,
        })),
    }));

    // Workouts: finished ones only; archived ones are deleted for the phone.
    // (A start the phone could not read would fail its whole sync: such a row is left out.)
    const workoutRows = (await changed('workout', since, forced('workout'), (query) => query.whereNotNull('ended_at'))).filter((row) => parseTime(row.started_at) !== null);
    const live = workoutRows.filter((row) => !row.archived_at);
    const sets: Row[] = await inChunks(live.map((row) => row.id), (chunk) => mine('workout_sets').whereIn('workout_id', chunk).orderBy(['exercise_order', 'set_number', 'id']));
    const workouts = live.map((row) => {
        let plan: Row[] = [];
        try { plan = JSON.parse(row.plan ?? '[]'); } catch { /* no plan */ }
        if (!Array.isArray(plan)) plan = [];
        const own = sets.filter((set) => set.workout_id === row.id);
        // Sets outside the plan (older data) get an entry of their own.
        const orders = [...new Set([...plan.keys(), ...own.map((set) => Number(set.exercise_order))])].sort((a, b) => a - b);
        return {
            uuid: row.uuid, routine_uuid: row.routine_id ? routineUuids.get(row.routine_id) ?? null : null, name: row.name ?? null,
            started_at: isoTime(row.started_at), ended_at: isoTime(row.ended_at), notes: row.notes ?? null, updated_at: isoTime(row.updated_at),
            entries: orders.map((order, position) => {
                const item = plan[order];
                const lines = own.filter((set) => Number(set.exercise_order) === order);
                const exerciseId = item?.exercise_id ?? lines[0]?.exercise_id;
                return {
                    exercise_uuid: exerciseUuids.get(exerciseId) ?? null, position,
                    target_sets: int(item?.sets, 0, 1e6) ?? lines.filter((set) => !set.is_warmup).length,
                    rep_min: int(item?.rep_min, 0, 1e6), rep_max: int(item?.rep_max, 0, 1e6), rest_seconds: int(item?.rest_seconds, 0, 1e6), superset: item?.superset || null,
                    sets: lines.map((set, index) => ({
                        uuid: uuidOf(set.uuid), position: index, weight: finite(set.weight), reps: int(set.reps, 0, 1e6), rpe: finite(set.rpe), heart_rate: finite(set.heart_rate),
                        type: bool(set.is_warmup) ? 'warmup' : SET_TYPES.includes(set.set_type) && set.set_type !== 'warmup' ? set.set_type : 'normal',
                        done_at: isoTime(set.done_at) ?? isoTime(row.started_at),
                    })),
                };
            }),
        };
    });

    const body_metrics = (await changed('body_metric', since, forced('body_metric'))).map((row) => ({
        uuid: row.uuid, date: String(row.date).slice(0, 10), weight_kg: finite(row.weight_kg), waist_cm: finite(row.waist_cm), body_fat: finite(row.body_fat),
        notes: row.notes ?? null, measurements: Object.fromEntries(MEASUREMENTS.map((column) => [column, finite(row[column])])), updated_at: isoTime(row.updated_at),
    }));
    const food_entries = (await changed('food_entry', since, forced('food_entry'))).map((row) => ({
        uuid: row.uuid, date: String(row.date).slice(0, 10), meal: row.meal ?? null, label: row.label, kcal: finite(row.kcal), protein: finite(row.protein),
        carbs: finite(row.carbs), fat: finite(row.fat), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at),
    }));
    const my_foods = (await changed('my_food', since, forced('my_food'))).map((row) => ({
        uuid: row.uuid, name: row.name, kcal: finite(row.kcal), protein: finite(row.protein), carbs: finite(row.carbs), fat: finite(row.fat), updated_at: isoTime(row.updated_at),
    }));

    // Deletions: noted by the triggers, minus the uuids that exist again; plus the archived workouts.
    const deleted: { kind: Kind; uuid: string }[] = [];
    const seen = new Set<string>();
    const add = (kind: Kind, uuid: string) => { const key = `${kind}:${uuid}`; if (!seen.has(key)) { seen.add(key); deleted.push({ kind, uuid }); } };
    const notes: Row[] = await db('sync_deletions').where('user_id', uid()).where('rev', '>', since).orderBy('rev').select('kind', 'uuid');
    const alive = new Map<Kind, Set<string>>();
    for (const kind of KINDS) {
        const uuids = [...new Set(notes.filter((note) => note.kind === kind).map((note) => String(note.uuid)))];
        const found = new Set<string>();
        for (let i = 0; i < uuids.length; i += 500) {
            const query = mine(TABLE[kind]).whereIn('uuid', uuids.slice(i, i + 500));
            if (kind === 'workout') query.whereNull('archived_at');
            for (const row of await query.select('uuid')) found.add(String(row.uuid));
        }
        alive.set(kind, found);
    }
    for (const note of notes) if (KINDS.includes(note.kind) && !alive.get(note.kind)!.has(String(note.uuid))) add(note.kind, String(note.uuid));
    for (const row of workoutRows) if (row.archived_at) add('workout', row.uuid);

    return { exercises: exercises.map(exerciseDto), routines, workouts, body_metrics, food_entries, my_foods, deleted };
}

// ---------- The request ----------

/** Applies what the phone sends and answers with what changed on the server since its cursor (one transaction). */
export async function sync(body: SyncRequest): Promise<SyncResponse> {
    return transaction(db, async () => {
        const current = await clock();
        const since = body.since === null || body.since === undefined ? 0 : revOf(body.since);
        // A cursor this server did not give (an older server, a database restored from a backup): nothing is applied, the
        // phone forgets its cursor and its last sending date, then syncs again from scratch (everything, both ways).
        if (since === null || since > current) {
            return { cursor: null, reset: true, exercises: [], routines: [], workouts: [], body_metrics: [], food_entries: [], my_foods: [], deleted: [], rejected: [] };
        }
        const push = new Push(since === 0);
        const exercises = list(body.exercises, MAX.exercises);
        const routines = list(body.routines, MAX.routines);
        const workouts = list(body.workouts, MAX.workouts);
        const metrics = list(body.body_metrics, MAX.body_metrics);
        const foods = list(body.food_entries, MAX.food_entries);
        const myFoods = list(body.my_foods, MAX.my_foods);
        for (const [kind, rows] of [['exercise', exercises], ['routine', routines], ['workout', workouts], ['body_metric', metrics], ['food_entry', foods], ['my_food', myFoods]] as [Kind, Row[]][]) {
            for (const row of rows) { const uuid = uuidOf(row.uuid); if (uuid) push.sent.get(kind)!.add(uuid); }
        }

        for (const row of exercises) await pushExercise(push, row);
        for (const row of myFoods) await pushMyFood(push, row);
        for (const row of routines) await pushRoutine(push, row);
        const kinds = new Map<number, string>((await mine('exercises').select('id', 'kind')).map((row: Row) => [row.id, row.kind]));
        for (const row of workouts) await pushWorkout(push, row, kinds);
        for (const row of metrics) await pushBodyMetric(push, row);
        for (const row of foods) await pushFoodEntry(push, row);
        // Deletions last, those that use exercises before the exercises.
        const order: Kind[] = ['workout', 'routine', 'body_metric', 'food_entry', 'my_food', 'exercise'];
        const deletions = list(body.deleted, MAX.deleted).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
        for (const row of deletions) await pushDeletion(push, row);

        const changes = await pull(since, push);
        return { cursor: cursorOf(await clock()), ...changes, rejected: push.rejected };
    });
}
