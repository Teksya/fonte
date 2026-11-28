// 1RM calculator: from a set (load × reps), the estimated one-rep max and the load to use at each percentage,
// with the usual number of repetitions and the plates per side.
import { fillSchema, Select, TextInput } from '@navette-js/forms';
import { KeyValueEntry } from '@navette-js/infolists';
import { Page } from '@navette-js/panels';
import { Callout, EmbeddedSchema, Form, Section, Text, type Schema } from '@navette-js/schemas';
import { mine } from '../../database.ts';
import { defineEnum } from '@navette-js/support';
import { e1rm, plates, repsAt } from '../../gym.ts';
import { exerciseOptions } from '../../options.ts';

const Bar = defineEnum({
    '20': { label: 'Barre olympique · 20 kg' },
    '15': { label: 'Barre femme · 15 kg' },
    '10': { label: 'Barre courte / EZ · 10 kg' },
    '0': { label: 'Sans barre (machine, haltères)' },
});
const PERCENTS = [100, 95, 90, 85, 80, 75, 70, 65, 60, 50];
const fr = (n: number) => String(n).replace('.', ',');
const number = (v: unknown) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };

export class Calculateur extends Page {
    static slug = 'calculateur';
    static title = 'Calculateur 1RM';
    static navigationLabel = 'Calculateur 1RM';
    static navigationIcon = 'o-calculator';
    static navigationGroup = 'Entraînement';
    static navigationSort = 40;

    data: Record<string, unknown> = {};

    mount(): void {
        fillSchema(this.getSchema('form'), this.data);
        Object.assign(this.data, { bar: '20' });
    }

    formSchema(schema: Schema): Schema {
        return schema.components([
            Section.make('Ta série')
                .icon('o-calculator')
                .description('Une série dure, proche de l\'échec. Le calcul est fiable jusqu\'à 10-12 répétitions.')
                .schema([
                    Select.make('exercise_id').label('Partir de mon record sur').placeholder('Choisir un exercice (facultatif)')
                        .options(() => exerciseOptions(), { searchOnServer: false }).searchable()
                        .live().afterStateUpdated(async ({ state, set }) => {
                            if (!state) return;
                            const best = await mine('workout_sets').where('exercise_id', Number(state)).where('is_warmup', false).where('is_archived', false)
                                .whereNotNull('e1rm').orderBy('e1rm', 'desc').first('weight', 'reps');
                            if (best) { set('weight', best.weight); set('reps', best.reps); }
                        })
                        .columnSpan('full'),
                    TextInput.make('weight').label('Charge').suffix('kg').inputMode('decimal').live({ debounce: 400 }),
                    TextInput.make('reps').label('Répétitions').inputMode('numeric').live({ debounce: 400 }),
                    Select.make('bar').label('Barre').options(Bar).selectablePlaceholder(false).live().columnSpan('full'),
                ])
                .columns({ default: 2 }),
        ]);
    }

    contentSchema(schema: Schema): Schema {
        const weight = number(this.data.weight), reps = number(this.data.reps), bar = Number(this.data.bar ?? 20);
        const max = weight && reps ? e1rm(weight, Math.round(reps)) : 0;
        const table: Record<string, string> = {};
        for (const percent of PERCENTS) {
            const load = Math.round((max * percent) / 100 / 2.5) * 2.5;
            const side = bar > 0 ? plates(load, bar) : null;
            table[`${percent} % · ${repsAt(percent)} rép.`] = `${fr(load)} kg${side ? ` · ${side} par côté` : ''}`;
        }
        return schema.components([
            Form.make([EmbeddedSchema.make('form')]).id('form'),
            ...(max
                ? [Section.make(`1RM estimé : ${fr(max)} kg`)
                    .icon('o-trophy')
                    .description(`D'après ${fr(weight!)} kg × ${Math.round(reps!)} (formule d'Epley). Charges arrondies à 2,5 kg.`)
                    .schema([
                        KeyValueEntry.make('table').hiddenLabel().state(() => table).keyLabel('Intensité · répétitions possibles').valueLabel(bar > 0 ? 'Charge · disques' : 'Charge'),
                        Text.make('Repères : 85 % et plus pour la force, 65 à 80 % pour le volume, 50 à 60 % pour la technique et l\'échauffement.').size('sm').color('gray'),
                    ])]
                : [Callout.make('Entre une charge et un nombre de répétitions').description('Ou choisis un exercice : le calcul part de ta meilleure série.').icon('o-information-circle').color('gray')]),
        ]);
    }
}
