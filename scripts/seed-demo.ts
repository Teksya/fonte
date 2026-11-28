// Demo data: two routines and six weeks of history. Run with `node --env-file=.env scripts/seed-demo.ts`.
// Only for trying the app: it writes into the database of .env.
import { db, migrate } from '../src/database.ts';
import { e1rm } from '../src/gym.ts';

await migrate();
const id = async (name: string) => (await db('exercises').where('name', name).first('id')).id as number;
const stamp = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

const routines: [string, [string, number][]][] = [
    ['Push', [['Développé couché', 3], ['Développé incliné haltères', 3], ['Élévations latérales', 3], ['Extension triceps poulie', 3]]],
    ['Pull', [['Tractions', 3], ['Rowing barre', 3], ['Curl barre', 3], ['Oiseau / face pull', 3]]],
    ['Jambes', [['Squat', 3], ['Soulevé de terre roumain', 3], ['Leg curl', 3], ['Mollets debout', 3]]],
];
const start: Record<string, number> = {
    'Développé couché': 70, 'Développé incliné haltères': 24, 'Élévations latérales': 8, 'Extension triceps poulie': 20,
    Tractions: 0, 'Rowing barre': 60, 'Curl barre': 25, 'Oiseau / face pull': 15,
    Squat: 90, 'Soulevé de terre roumain': 80, 'Leg curl': 35, 'Mollets debout': 60,
};

for (const [sort, [name, items]] of routines.entries()) {
    const [routineId] = await db('routines').insert({ name, sort, created_at: stamp(new Date()), updated_at: stamp(new Date()) });
    for (const [position, [exercise, sets]] of items.entries()) {
        await db('routine_exercises').insert({ routine_id: routineId, exercise_id: await id(exercise), sort: position + 1, sets });
    }
    // Six weeks, twice a week, with a slow progression (and a stall on the rowing).
    for (let session = 0; session < 12; session++) {
        const day = new Date(Date.now() - (42 - session * 3.5 - sort) * 86400000);
        day.setHours(18, 0, 0, 0);
        const [workoutId] = await db('workouts').insert({
            routine_id: routineId, name, started_at: stamp(day), ended_at: stamp(new Date(day.getTime() + 70 * 60000)),
            plan: JSON.stringify(items.map(() => ({}))), created_at: stamp(day), updated_at: stamp(day),
        });
        for (const [order, [exercise]] of items.entries()) {
            const stalled = exercise === 'Rowing barre' && session > 6;
            const weight = start[exercise] + Math.floor((stalled ? 6 : session) / 2) * 2.5;
            for (let n = 1; n <= 3; n++) {
                const reps = 6 + (session % 2) * 2 - (n === 3 ? 1 : 0);
                await db('workout_sets').insert({
                    workout_id: workoutId, exercise_id: await id(exercise), exercise_order: order, set_number: n,
                    weight, reps, is_warmup: false, e1rm: weight > 0 ? e1rm(weight, reps) : null,
                    done_at: stamp(new Date(day.getTime() + (order * 15 + n * 4) * 60000)), created_at: stamp(day), updated_at: stamp(day),
                });
            }
        }
    }
}
console.log('Demo data added.');
await db.destroy();
