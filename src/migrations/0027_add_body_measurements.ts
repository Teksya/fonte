import type { Knex } from '@navette-js/database';

// Full body measurements (neck to calf, in cm), next to the waist: entered on the site or the iPhone, synced both ways.
const MEASUREMENTS = ['neck_cm', 'shoulders_cm', 'chest_cm', 'arm_cm', 'forearm_cm', 'hips_cm', 'thigh_cm', 'calf_cm'] as const;

export async function up(db: Knex): Promise<void> {
    await db.schema.alterTable('body_metrics', (table) => {
        for (const column of MEASUREMENTS) table.float(column).nullable();
    });
}

export async function down(db: Knex): Promise<void> {
    await db.schema.alterTable('body_metrics', (table) => {
        for (const column of MEASUREMENTS) table.dropColumn(column);
    });
}
