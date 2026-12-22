// Ready-made programs: classic splits built from the exercise catalog, installed as the user's rotation.
import { defineEnum, type EnumValue } from '@navette-js/support';
import { db, mine } from './database.ts';
import { now } from './gym.ts';
import { archiveRoutines } from './cleanup.ts';

/** [exercise name in the catalog, sets, rep min, rep max, rest in seconds] */
type Item = [string, number, number, number, number];
type Program = { routines: { name: string; items: Item[] }[] };

export const ProgramKind = defineEnum({
    full_body_debutant: { label: 'Full body débutant · 3 j/sem.', description: 'Deux séances A/B en alternance, machines et haltères, faciles à apprendre. Idéal pour commencer.', color: 'success' },
    full_body_maison: { label: 'Poids du corps · 3 j/sem.', description: 'Sans matériel (ou presque) : pompes, rowing inversé, squats goblet. Pour la maison ou une salle peu équipée.', color: 'success' },
    haut_bas: { label: 'Haut / Bas · 4 j/sem.', description: 'Haut A, Bas A, Haut B, Bas B : chaque muscle deux fois par semaine, bon équilibre force et volume.', color: 'info' },
    ppl: { label: 'Push / Pull / Legs · 3 ou 6 j/sem.', description: 'Poussée, tirage, jambes. En 6 jours, chaque muscle deux fois par semaine : pour les intermédiaires.', color: 'warning' },
    force_5x5: { label: 'Force 5×5 · 3 j/sem.', description: 'Squat à chaque séance, développé couché / militaire et soulevés en alternance : priorité aux charges lourdes.', color: 'danger' },
    fessiers: { label: 'Fessiers et bas du corps · 3 j/sem.', description: 'Deux séances centrées sur les fessiers et les cuisses, une séance de haut du corps pour garder l\'équilibre.', color: 'info' },
    halteres: { label: 'Haltères seuls · 3 j/sem.', description: 'Deux séances A/B en alternance avec une paire d\'haltères et un banc : tout le corps, à la maison ou en voyage.', color: 'success' },
    force_volume: { label: 'Force et volume · 4 j/sem.', description: 'Deux séances lourdes puis deux séances plus longues et plus légères : pour les intermédiaires qui veulent les deux.', color: 'warning' },
});
export type ProgramKind = EnumValue<typeof ProgramKind>;

const PROGRAMS: Record<ProgramKind, Program> = {
    full_body_debutant: { routines: [
        { name: 'Full body A', items: [['Presse à cuisses', 3, 10, 12, 120], ['Développé couché haltères', 3, 8, 12, 120], ['Tirage vertical', 3, 10, 12, 90], ['Leg curl', 3, 10, 12, 90], ['Élévations latérales', 2, 12, 15, 60], ['Gainage', 2, 30, 60, 60]] },
        { name: 'Full body B', items: [['Squat goblet', 3, 8, 12, 120], ['Presse pectorale (machine)', 3, 10, 12, 90], ['Tirage horizontal', 3, 10, 12, 90], ['Pont fessier', 3, 10, 15, 90], ['Curl marteau', 2, 10, 12, 60], ['Extension triceps poulie', 2, 10, 12, 60]] },
    ] },
    full_body_maison: { routines: [
        { name: 'Maison A', items: [['Squat goblet', 3, 10, 15, 90], ['Pompes', 3, 8, 15, 90], ['Rowing inversé', 3, 8, 12, 90], ['Pont fessier', 3, 12, 20, 60], ['Gainage', 3, 30, 60, 60]] },
        { name: 'Maison B', items: [['Fentes bulgares', 3, 8, 12, 90], ['Traction assistée (élastique)', 3, 5, 10, 120], ['Développé épaules haltères', 3, 8, 12, 90], ['Rowing haltère', 3, 8, 12, 90], ['Curl marteau', 2, 10, 15, 60]] },
    ] },
    haut_bas: { routines: [
        { name: 'Haut A', items: [['Développé couché', 4, 6, 8, 180], ['Rowing barre', 4, 6, 8, 150], ['Développé épaules haltères', 3, 8, 12, 120], ['Tirage vertical', 3, 8, 12, 90], ['Curl barre', 2, 10, 12, 60], ['Extension triceps poulie', 2, 10, 12, 60]] },
        { name: 'Bas A', items: [['Squat', 4, 5, 8, 180], ['Soulevé de terre roumain', 3, 8, 10, 150], ['Leg extension', 3, 10, 15, 90], ['Leg curl', 3, 10, 15, 90], ['Mollets debout', 3, 10, 15, 60]] },
        { name: 'Haut B', items: [['Développé incliné haltères', 4, 8, 10, 150], ['Tractions', 4, 6, 10, 150], ['Écarté à la poulie', 3, 12, 15, 60], ['Rowing haltère', 3, 8, 12, 90], ['Élévations latérales', 3, 12, 15, 60], ['Curl marteau', 2, 10, 12, 60]] },
        { name: 'Bas B', items: [['Presse à cuisses', 4, 8, 12, 150], ['Hip thrust', 3, 8, 12, 120], ['Fentes bulgares', 3, 8, 12, 90], ['Leg curl', 3, 10, 15, 90], ['Crunch à la poulie', 3, 10, 15, 60]] },
    ] },
    ppl: { routines: [
        { name: 'Push', items: [['Développé couché', 4, 6, 10, 180], ['Développé militaire', 3, 6, 10, 150], ['Développé incliné haltères', 3, 8, 12, 120], ['Élévations latérales', 3, 12, 15, 60], ['Extension triceps poulie', 3, 10, 12, 60]] },
        { name: 'Pull', items: [['Tractions', 4, 6, 10, 150], ['Rowing barre', 3, 6, 10, 150], ['Tirage horizontal', 3, 10, 12, 90], ['Oiseau / face pull', 3, 12, 15, 60], ['Curl barre', 3, 8, 12, 60], ['Curl marteau', 2, 10, 12, 60]] },
        { name: 'Legs', items: [['Squat', 4, 6, 10, 180], ['Soulevé de terre roumain', 3, 8, 10, 150], ['Presse à cuisses', 3, 10, 12, 120], ['Leg curl', 3, 10, 12, 90], ['Mollets debout', 4, 10, 15, 60], ['Crunch à la poulie', 3, 10, 15, 60]] },
    ] },
    force_5x5: { routines: [
        { name: '5×5 A', items: [['Squat', 5, 5, 5, 180], ['Développé couché', 5, 5, 5, 180], ['Rowing barre', 5, 5, 5, 150], ['Gainage', 2, 30, 60, 60]] },
        { name: '5×5 B', items: [['Squat', 5, 5, 5, 180], ['Développé militaire', 5, 5, 5, 180], ['Soulevé de terre', 1, 5, 5, 240], ['Tractions', 3, 5, 8, 150]] },
    ] },
    fessiers: { routines: [
        { name: 'Fessiers A', items: [['Hip thrust', 4, 8, 12, 150], ['Fentes bulgares', 3, 8, 12, 90], ['Soulevé de terre roumain', 3, 8, 10, 150], ['Leg curl', 3, 10, 15, 60], ['Gainage', 3, 30, 60, 60]] },
        { name: 'Haut du corps', items: [['Développé couché haltères', 3, 8, 12, 120], ['Tirage vertical', 3, 8, 12, 90], ['Développé épaules haltères', 3, 8, 12, 90], ['Tirage horizontal', 3, 8, 12, 90], ['Élévations latérales', 3, 12, 15, 60]] },
        { name: 'Fessiers B', items: [['Presse à cuisses', 4, 8, 12, 120], ['Hip thrust', 3, 10, 15, 120], ['Squat goblet', 3, 10, 12, 90], ['Pont fessier', 3, 12, 20, 60], ['Mollets debout', 3, 10, 15, 60]] },
    ] },
    halteres: { routines: [
        { name: 'Haltères A', items: [['Squat goblet', 4, 8, 12, 90], ['Développé couché haltères', 4, 8, 12, 120], ['Rowing haltère', 4, 8, 12, 90], ['Élévations latérales', 3, 12, 15, 60], ['Curl marteau', 3, 10, 15, 60]] },
        { name: 'Haltères B', items: [['Fentes bulgares', 4, 8, 12, 90], ['Développé épaules haltères', 4, 8, 12, 90], ['Rowing haltère', 3, 10, 12, 90], ['Développé incliné haltères', 3, 8, 12, 120], ['Pont fessier', 3, 12, 20, 60], ['Gainage', 2, 30, 60, 60]] },
    ] },
    force_volume: { routines: [
        { name: 'Force haut', items: [['Développé couché', 5, 3, 5, 210], ['Rowing barre', 5, 4, 6, 180], ['Développé militaire', 3, 4, 6, 180], ['Tractions', 3, 5, 8, 150]] },
        { name: 'Force bas', items: [['Squat', 5, 3, 5, 210], ['Soulevé de terre', 3, 3, 5, 240], ['Presse à cuisses', 3, 6, 8, 150], ['Gainage', 3, 30, 60, 60]] },
        { name: 'Volume haut', items: [['Développé incliné haltères', 4, 8, 12, 120], ['Tirage horizontal', 4, 8, 12, 90], ['Écarté à la poulie', 3, 12, 15, 60], ['Élévations latérales', 4, 12, 20, 60], ['Curl marteau', 3, 10, 15, 60], ['Extension triceps poulie', 3, 10, 15, 60]] },
        { name: 'Volume bas', items: [['Hip thrust', 4, 8, 12, 120], ['Fentes bulgares', 3, 8, 12, 90], ['Leg curl', 4, 10, 15, 60], ['Leg extension', 3, 12, 15, 60], ['Mollets debout', 4, 10, 15, 60], ['Crunch à la poulie', 3, 10, 15, 60]] },
    ] },
};

/** Text shown under the program choice: its sessions and exercises. */
export function describeProgram(kind: ProgramKind): string[] {
    return PROGRAMS[kind].routines.map((r) => `${r.name} : ${r.items.map(([name, sets, min, max]) => `${name} ${sets}×${min === max ? min : `${min}-${max}`}`).join(', ')}`);
}

/** Adds the program's sessions to the user's rotation; with `replace`, the current sessions are archived first (nothing is deleted). */
export async function installProgram(kind: ProgramKind, replace: boolean): Promise<{ routines: string[]; archived: number }> {
    const program = PROGRAMS[kind];
    if (!program) throw new Error('Programme inconnu.');
    let archived = 0;
    if (replace) {
        const ids = (await mine('routines').whereNull('archived_at').select('id')).map((r: { id: number }) => r.id);
        archived = await archiveRoutines(ids);
    }
    // The user's exercise of each name; one they archived comes back, one they deleted is copied again from the catalog.
    const names = [...new Set(program.routines.flatMap((r) => r.items.map(([name]) => name)))];
    const ids = new Map<string, number>();
    for (const name of names) {
        const own = await mine('exercises').where('name', name).orderBy('is_archived').first('id', 'is_archived');
        if (own) {
            if (own.is_archived) await mine('exercises').where('id', own.id).update({ is_archived: false, updated_at: now() });
            ids.set(name, own.id);
            continue;
        }
        const template = await db('exercises').whereNull('user_id').where('name', name).first();
        if (!template) throw new Error(`Exercice absent du catalogue : ${name}`);
        const { id, user_id, ...copy } = template;
        const [newId] = await mine('exercises').insert({ ...copy, is_archived: false, created_at: now(), updated_at: now() });
        ids.set(name, Number(typeof newId === 'object' ? (newId as any).id : newId));
    }
    const last = await mine('routines').whereNull('archived_at').max('sort as sort').first();
    let sort = Number(last?.sort ?? 0);
    for (const routine of program.routines) {
        const [routineId] = await mine('routines').insert({ name: routine.name, notes: ProgramKind.getLabel(kind), sort: ++sort, created_at: now(), updated_at: now() });
        let order = 0;
        for (const [name, sets, repMin, repMax, rest] of routine.items) {
            await mine('routine_exercises').insert({ routine_id: Number(routineId), exercise_id: ids.get(name), sort: order++, sets, rep_min: repMin, rep_max: repMax, rest_seconds: rest });
        }
    }
    return { routines: program.routines.map((r) => r.name), archived };
}
