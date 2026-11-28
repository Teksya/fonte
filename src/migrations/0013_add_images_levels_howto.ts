import type { Knex } from '@navette-js/database';

// [name, free-exercise-db id, level, how-to]
const KNOWN: [string, string, string, string][] = [
    ['Développé couché', 'Barbell_Bench_Press_-_Medium_Grip', 'intermediaire', 'Omoplates serrées, pieds au sol. Descends la barre au bas des pectoraux, coudes à 45°, puis pousse.'],
    ['Développé incliné haltères', 'Incline_Dumbbell_Press', 'debutant', 'Banc à 30°. Descends les haltères au niveau du haut des pecs, puis pousse en les rapprochant.'],
    ['Écarté à la poulie', 'Cable_Crossover', 'debutant', 'Bras légèrement fléchis et fixes, ramène les poignées devant toi en serrant les pecs.'],
    ['Dips', 'Dips_-_Triceps_Version', 'intermediaire', 'Descends jusqu\'à avoir les bras à 90°, épaules basses, puis remonte. Trop dur : dips assistés ou au banc.'],
    ['Développé militaire', 'Barbell_Shoulder_Press', 'intermediaire', 'Debout, abdos et fessiers serrés. Pousse la barre au-dessus de la tête sans cambrer.'],
    ['Élévations latérales', 'Side_Lateral_Raise', 'debutant', 'Monte les haltères sur les côtés jusqu\'aux épaules, coudes légèrement fléchis, sans élan.'],
    ['Oiseau / face pull', 'Face_Pull', 'debutant', 'Corde à hauteur du visage, tire vers le front en écartant les mains, coudes hauts.'],
    ['Tractions', 'Pullups', 'intermediaire', 'Pars bras tendus, tire jusqu\'au menton au-dessus de la barre en serrant les omoplates. Trop dur : traction assistée ou tirage vertical.'],
    ['Tirage vertical', 'Wide-Grip_Lat_Pulldown', 'debutant', 'Tire la barre vers le haut de la poitrine, buste légèrement incliné, coudes vers le bas.'],
    ['Rowing barre', 'Bent_Over_Barbell_Row', 'intermediaire', 'Buste penché à 45°, dos plat. Tire la barre vers le nombril en serrant les omoplates.'],
    ['Rowing haltère', 'One-Arm_Dumbbell_Row', 'debutant', 'Un genou et une main sur le banc, dos plat. Tire l\'haltère vers la hanche.'],
    ['Tirage horizontal', 'Seated_Cable_Rows', 'debutant', 'Dos droit, tire la poignée vers le ventre en serrant les omoplates, sans balancer le buste.'],
    ['Soulevé de terre', 'Barbell_Deadlift', 'avance', 'Barre contre les tibias, dos plat. Pousse le sol avec les jambes, la barre reste collée au corps.'],
    ['Curl barre', 'Barbell_Curl', 'debutant', 'Coudes fixes le long du corps, monte la barre sans balancer le buste.'],
    ['Curl marteau', 'Hammer_Curls', 'debutant', 'Prise neutre (pouces vers le haut), coudes fixes.'],
    ['Extension triceps poulie', 'Triceps_Pushdown', 'debutant', 'Coudes collés au corps, pousse la barre vers le bas jusqu\'à tendre les bras.'],
    ['Barre au front', 'Lying_Triceps_Press', 'intermediaire', 'Allongé, descends la barre vers le front en ne bougeant que les avant-bras.'],
    ['Squat', 'Barbell_Squat', 'intermediaire', 'Barre sur les trapèzes, pieds largeur d\'épaules. Descends cuisses parallèles au sol, dos droit, genoux dans l\'axe des pieds. Trop dur : squat goblet ou presse.'],
    ['Presse à cuisses', 'Leg_Press', 'debutant', 'Pieds largeur d\'épaules, descends jusqu\'à 90° sans décoller le bas du dos.'],
    ['Fentes bulgares', 'Split_Squat_with_Dumbbells', 'intermediaire', 'Pied arrière sur un banc, descends le genou arrière vers le sol, buste droit.'],
    ['Leg extension', 'Leg_Extensions', 'debutant', 'Tends les jambes complètement, contrôle la descente.'],
    ['Soulevé de terre roumain', 'Romanian_Deadlift', 'intermediaire', 'Jambes presque tendues, pousse les fesses en arrière en gardant le dos plat, barre le long des cuisses.'],
    ['Leg curl', 'Seated_Leg_Curl', 'debutant', 'Ramène les talons sous le siège, contrôle le retour.'],
    ['Hip thrust', 'Barbell_Hip_Thrust', 'intermediaire', 'Haut du dos sur le banc, pousse les hanches vers le haut en serrant les fessiers.'],
    ['Mollets debout', 'Standing_Calf_Raises', 'debutant', 'Monte sur la pointe des pieds le plus haut possible, descends en étirant.'],
    ['Crunch à la poulie', 'Cable_Crunch', 'debutant', 'À genoux, enroule le buste vers le bas en contractant les abdos, hanches fixes.'],
    ['Gainage', 'Plank', 'debutant', 'Corps aligné des épaules aux talons, abdos et fessiers serrés, respire.'],
];

// Beginner exercises and progressions: [name, muscle, equipment, kind, rest, rep min, rep max, increment, id, how-to]
const BEGINNER: [string, string, string, string, number, number, number, number, string, string][] = [
    ['Traction assistée (élastique)', 'dos', 'poids_du_corps', 'assisted', 120, 5, 10, 0, 'Band_Assisted_Pull-Up', 'L\'élastique aide en bas du mouvement. Prends un élastique moins fort quand tu fais 10 reps propres.'],
    ['Rowing inversé', 'dos', 'poids_du_corps', 'bodyweight', 90, 8, 12, 0, 'Inverted_Row', 'Sous une barre basse, corps gainé, tire la poitrine vers la barre. Plus les pieds sont loin, plus c\'est dur.'],
    ['Squat goblet', 'quadriceps', 'halteres', 'weight', 90, 8, 12, 2, 'Goblet_Squat', 'Haltère contre la poitrine, descends entre tes jambes en gardant le buste droit. Idéal pour apprendre le squat.'],
    ['Pompes', 'pectoraux', 'poids_du_corps', 'bodyweight', 90, 6, 15, 0, 'Pushups', 'Corps gainé, poitrine près du sol. Trop dur : mains surélevées sur un banc.'],
    ['Développé couché haltères', 'pectoraux', 'halteres', 'weight', 120, 8, 12, 2, 'Dumbbell_Bench_Press', 'Plus facile à apprendre que la barre : descends les haltères au niveau des pecs, pousse.'],
    ['Presse pectorale (machine)', 'pectoraux', 'machine', 'weight', 90, 8, 12, 5, 'Leverage_Chest_Press', 'Poignées à hauteur de poitrine, pousse sans décoller le dos du dossier.'],
    ['Développé épaules haltères', 'epaules', 'halteres', 'weight', 90, 8, 12, 2, 'Dumbbell_Shoulder_Press', 'Assis dos calé, pousse les haltères au-dessus de la tête sans cambrer.'],
    ['Pont fessier', 'fessiers', 'poids_du_corps', 'bodyweight', 60, 10, 20, 0, 'Butt_Lift_Bridge', 'Allongé, pieds au sol, monte les hanches en serrant les fessiers. Ajoute un poids sur les hanches pour progresser.'],
];

export async function up(db: Knex): Promise<void> {
    await db.schema.alterTable('exercises', (table) => {
        table.string('image_key').nullable();
        table.string('level').defaultTo('debutant');
        table.text('howto').nullable();
    });
    for (const [name, image_key, level, howto] of KNOWN) {
        await db('exercises').where('name', name).update({ image_key, level, howto });
    }
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
    for (const [name, muscle, equipment, kind, rest_seconds, rep_min, rep_max, increment_kg, image_key, howto] of BEGINNER) {
        if (await db('exercises').where('name', name).first('id')) continue;
        await db('exercises').insert({ name, muscle, equipment, kind, rest_seconds, rep_min, rep_max, increment_kg, image_key, level: 'debutant', howto, created_at: stamp, updated_at: stamp });
    }
}
