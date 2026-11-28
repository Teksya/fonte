import type { Knex } from '@navette-js/database';

// [name, muscle, equipment, kind, rest seconds, rep min, rep max, increment kg]
const EXERCISES: [string, string, string, string, number, number, number, number][] = [
    ['Développé couché', 'pectoraux', 'barre', 'weight', 180, 5, 8, 2.5],
    ['Développé incliné haltères', 'pectoraux', 'halteres', 'weight', 120, 8, 12, 2],
    ['Écarté à la poulie', 'pectoraux', 'poulie', 'weight', 90, 10, 15, 2.5],
    ['Dips', 'triceps', 'poids_du_corps', 'bodyweight', 120, 6, 12, 2.5],
    ['Développé militaire', 'epaules', 'barre', 'weight', 150, 5, 8, 2.5],
    ['Élévations latérales', 'epaules', 'halteres', 'weight', 60, 12, 20, 1],
    ['Oiseau / face pull', 'epaules', 'poulie', 'weight', 60, 12, 20, 2.5],
    ['Tractions', 'dos', 'poids_du_corps', 'bodyweight', 150, 5, 10, 2.5],
    ['Tirage vertical', 'dos', 'poulie', 'weight', 90, 8, 12, 5],
    ['Rowing barre', 'dos', 'barre', 'weight', 120, 6, 10, 2.5],
    ['Rowing haltère', 'dos', 'halteres', 'weight', 90, 8, 12, 2],
    ['Tirage horizontal', 'dos', 'poulie', 'weight', 90, 8, 12, 5],
    ['Soulevé de terre', 'lombaires', 'barre', 'weight', 210, 3, 6, 5],
    ['Curl barre', 'biceps', 'barre', 'weight', 75, 8, 12, 2.5],
    ['Curl marteau', 'biceps', 'halteres', 'weight', 60, 10, 15, 1],
    ['Extension triceps poulie', 'triceps', 'poulie', 'weight', 60, 10, 15, 2.5],
    ['Barre au front', 'triceps', 'barre', 'weight', 75, 8, 12, 2.5],
    ['Squat', 'quadriceps', 'barre', 'weight', 180, 5, 8, 2.5],
    ['Presse à cuisses', 'quadriceps', 'machine', 'weight', 120, 8, 12, 10],
    ['Fentes bulgares', 'quadriceps', 'halteres', 'weight', 90, 8, 12, 2],
    ['Leg extension', 'quadriceps', 'machine', 'weight', 60, 10, 15, 5],
    ['Soulevé de terre roumain', 'ischios', 'barre', 'weight', 150, 6, 10, 2.5],
    ['Leg curl', 'ischios', 'machine', 'weight', 60, 10, 15, 5],
    ['Hip thrust', 'fessiers', 'barre', 'weight', 120, 8, 12, 5],
    ['Mollets debout', 'mollets', 'machine', 'weight', 60, 10, 15, 5],
    ['Crunch à la poulie', 'abdos', 'poulie', 'weight', 60, 10, 15, 2.5],
    ['Gainage', 'abdos', 'poids_du_corps', 'time', 60, 30, 60, 0],
];

export async function up(db: Knex): Promise<void> {
    await db.schema.createTable('exercises', (table) => {
        table.increments('id');
        table.string('name').notNullable();
        table.string('muscle').notNullable();
        table.string('equipment').defaultTo('autre');
        table.string('kind').defaultTo('weight');
        table.integer('rest_seconds').defaultTo(120);
        table.integer('rep_min').defaultTo(8);
        table.integer('rep_max').defaultTo(12);
        table.float('increment_kg').defaultTo(2.5);
        table.text('notes').nullable();
        table.boolean('is_archived').defaultTo(false);
        table.timestamps();
    });

    await db.schema.createTable('routines', (table) => {
        table.increments('id');
        table.string('name').notNullable();
        table.text('notes').nullable();
        table.integer('sort').defaultTo(0);
        table.timestamps();
    });

    await db.schema.createTable('routine_exercises', (table) => {
        table.increments('id');
        table.integer('routine_id').notNullable().references('routines.id').onDelete('CASCADE');
        table.integer('exercise_id').notNullable().references('exercises.id').onDelete('CASCADE');
        table.integer('sort').defaultTo(0);
        table.integer('sets').defaultTo(3);
        table.integer('rep_min').nullable();
        table.integer('rep_max').nullable();
        table.integer('rest_seconds').nullable();
        table.string('superset').nullable();
        table.text('notes').nullable();
    });

    await db.schema.createTable('workouts', (table) => {
        table.increments('id');
        table.integer('routine_id').nullable().references('routines.id').onDelete('SET NULL');
        table.string('name').nullable();
        table.dateTime('started_at').notNullable();
        table.dateTime('ended_at').nullable();
        table.text('notes').nullable();
        // JSON list of the planned exercises: [{ exercise_id, sets, rep_min, rep_max, rest_seconds, superset }].
        table.text('plan').nullable();
        table.timestamps();
    });

    await db.schema.createTable('workout_sets', (table) => {
        table.increments('id');
        table.integer('workout_id').notNullable().references('workouts.id').onDelete('CASCADE');
        table.integer('exercise_id').notNullable().references('exercises.id').onDelete('CASCADE');
        table.integer('exercise_order').defaultTo(0);
        table.integer('set_number').defaultTo(1);
        table.float('weight').nullable();
        table.integer('reps').nullable();
        table.float('rpe').nullable();
        table.boolean('is_warmup').defaultTo(false);
        table.float('e1rm').nullable();
        table.string('client_id').nullable().unique();
        table.dateTime('done_at').nullable();
        table.timestamps();
        table.index(['exercise_id', 'done_at']);
    });

    await db.schema.createTable('body_metrics', (table) => {
        table.increments('id');
        table.date('date').notNullable();
        table.float('weight_kg').nullable();
        table.float('waist_cm').nullable();
        table.float('body_fat').nullable();
        table.text('notes').nullable();
        table.timestamps();
    });

    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
    await db('exercises').insert(EXERCISES.map(([name, muscle, equipment, kind, rest_seconds, rep_min, rep_max, increment_kg]) => ({
        name, muscle, equipment, kind, rest_seconds, rep_min, rep_max, increment_kg, created_at: stamp, updated_at: stamp,
    })));
}
