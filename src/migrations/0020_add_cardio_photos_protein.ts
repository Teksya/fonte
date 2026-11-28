import type { Knex } from '@navette-js/database';

const CARDIO = [
    ['Tapis de course', 'Marche rapide ou course. Commence par 5 minutes faciles, puis tiens une allure où tu peux encore dire une phrase.'],
    ['Vélo', 'Vélo d\'appartement ou de route. Selle à hauteur de hanche, jambe presque tendue en bas.'],
    ['Rameur', 'Pousse d\'abord avec les jambes, puis le buste, puis tire les bras ; reviens dans l\'ordre inverse. Dos droit.'],
    ['Vélo elliptique', 'Mouvement fluide, sans à-coups, talons posés. Sollicite peu les articulations.'],
];

export async function up(db: Knex): Promise<void> {
    // Cardio sets: distance in `weight` (km), duration in `reps` (minutes), plus the average heart rate.
    await db.schema.alterTable('workout_sets', (table) => { table.integer('heart_rate').nullable(); });
    // Progress photo of a measurement (private file).
    await db.schema.alterTable('body_metrics', (table) => { table.string('photo').nullable(); });
    await db.schema.createTable('protein_entries', (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.date('date').notNullable();
        table.integer('grams').notNullable();
        table.string('label').nullable();
        table.dateTime('created_at').notNullable();
        table.index(['user_id', 'date']);
    });

    // Cardio exercises: in the catalog (user_id null) and for every existing account.
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const owners: (number | null)[] = [null, ...(await db('users').pluck('id'))];
    for (const owner of owners) {
        for (const [name, howto] of CARDIO) {
            const query = db('exercises').where('name', name);
            if (owner === null) query.whereNull('user_id'); else query.where('user_id', owner);
            if (await query.first('id')) continue;
            await db('exercises').insert({
                user_id: owner, name, muscle: 'cardio', equipment: 'machine', kind: 'cardio', level: 'debutant', howto,
                rest_seconds: 60, rep_min: 10, rep_max: 30, increment_kg: 0, is_archived: false, created_at: stamp, updated_at: stamp,
            });
        }
    }
}

export async function down(db: Knex): Promise<void> {
    await db.schema.dropTableIfExists('protein_entries');
    await db.schema.alterTable('body_metrics', (table) => { table.dropColumn('photo'); });
    await db.schema.alterTable('workout_sets', (table) => { table.dropColumn('heart_rate'); });
}
