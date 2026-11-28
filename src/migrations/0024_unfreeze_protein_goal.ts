import type { Knex } from '@navette-js/database';

// The onboarding used to save the protein goal as if typed in Réglages, so it stayed at the weight of that day. It is now
// computed from the last weight. A saved goal is removed only when it is exactly what the onboarding computed from one
// of the account's weights; a goal the user changed by hand stays.
const perKg = (goal: string | null | undefined) => (goal === 'perte' ? 2 : goal === 'muscle' || goal === 'force' ? 1.8 : 1.6);

export async function up(db: Knex): Promise<void> {
    const goals = await db('user_settings').where('key', 'protein_goal').whereNot('value', '').select('user_id', 'value');
    for (const row of goals) {
        const profile = await db('user_settings').where({ user_id: row.user_id, key: 'profile' }).first('value');
        if (!profile) continue;
        let goal: string | null = null;
        try { goal = JSON.parse(profile.value)?.goal ?? null; } catch { continue; }
        const weights: number[] = await db('body_metrics').where('user_id', row.user_id).whereNotNull('weight_kg').pluck('weight_kg');
        const fromOnboarding = weights.some((weight) => Math.round((Number(weight) * perKg(goal)) / 5) * 5 === Number(row.value));
        if (fromOnboarding) await db('user_settings').where({ user_id: row.user_id, key: 'protein_goal' }).delete();
    }
}

export async function down(): Promise<void> { /* the computed goal stays */ }
