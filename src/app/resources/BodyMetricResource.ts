import { ObjectionAdapter } from '@navette-js/database';
import { Action } from '@navette-js/actions';
import { DatePicker, FileUpload, Textarea, TextInput } from '@navette-js/forms';
import { e, raw } from '@navette-js/support';
import { beforeAfter, photos } from '../../photos.ts';
import { BodyWeightChart } from '../widgets/BodyWeightChart.ts';
import { DeleteBulkAction, Resource } from '@navette-js/panels';
import type { Schema } from '@navette-js/schemas';
import { ImageColumn, TextColumn, type Table } from '@navette-js/tables';
import { kg } from '../../gym.ts';
import { BodyMetric } from '../../models/gym.ts';
import { uid } from '../../context.ts';

export class BodyMetricResource extends Resource {
    static slug = 'corps';
    static modelLabel = 'mesure';
    static pluralModelLabel = 'mesures';
    static navigationLabel = 'Poids & mensurations';
    static navigationIcon = 'o-scale';
    static navigationGroup = 'Entraînement';
    static navigationSort = 30;
    static adapter = new ObjectionAdapter(BodyMetric, { modify: (query) => { query.where('body_metrics.user_id', uid()); } });

    static widgets = [BodyWeightChart];
    static headerWidgets = [BodyWeightChart];

    static listHeaderActions = () => [
        Action.make('compare').label('Avant / après').icon('o-photo').color('gray')
            .modalHeading('Avant / après')
            .modalWidth('3xl')
            .modalContent(async () => {
                const pair = await beforeAfter();
                if (!pair) return 'Ajoute une photo à au moins deux mesures (même lumière, même pose, même heure si possible) pour les comparer ici.';
                const date = (value: string) => String(value).slice(0, 10).split('-').reverse().join('/');
                const card = (title: string, row: any) => `<figure style="margin:0;flex:1;min-width:0"><img src="${e(photos.url(row.photo) ?? '')}" alt="${e(title)}" style="width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:.75rem">
<figcaption style="margin-top:.5rem;font-size:.875rem"><strong>${e(title)}</strong> · ${e(date(row.date))}${row.weight_kg ? ` · ${e(kg(row.weight_kg))}` : ''}</figcaption></figure>`;
                const delta = pair.before.weight_kg && pair.after.weight_kg ? Math.round((pair.after.weight_kg - pair.before.weight_kg) * 10) / 10 : null;
                return raw(`<div style="display:flex;gap:1rem">${card('Avant', pair.before)}${card('Après', pair.after)}</div>${delta === null ? '' : `<p style="margin-top:.75rem;opacity:.8">${delta > 0 ? '+' : ''}${e(String(delta).replace('.', ','))} kg entre les deux photos.</p>`}`);
            })
            .modalSubmitAction(false).modalCancelActionLabel('Fermer'),
    ];

    static form(schema: Schema): Schema {
        return schema.components([
            DatePicker.make('date').label('Date').required().default(() => new Date().toISOString().slice(0, 10)),
            TextInput.make('weight_kg').label('Poids').numeric().step(0.1).suffix('kg'),
            TextInput.make('waist_cm').label('Tour de taille').numeric().step(0.5).suffix('cm'),
            TextInput.make('body_fat').label('Masse grasse').numeric().step(0.1).suffix('%'),
            ...([['neck_cm', 'Cou'], ['shoulders_cm', 'Épaules'], ['chest_cm', 'Poitrine'], ['arm_cm', 'Bras (contracté)'], ['forearm_cm', 'Avant-bras'],
                ['hips_cm', 'Hanches'], ['thigh_cm', 'Cuisse'], ['calf_cm', 'Mollet']] as const)
                .map(([column, label]) => TextInput.make(column).label(label).numeric().step(0.5).suffix('cm')),
            FileUpload.make('photo').label('Photo de progression').image().storage(photos).maxSize(10240).columnSpanFull()
                .helperText('Privée : toi seul peux la voir. Même lumière et même pose à chaque fois pour bien comparer.'),
            Textarea.make('notes').label('Notes').rows(2).columnSpanFull(),
        ]).columns(2);
    }

    static table(table: Table<BodyMetric>): Table<BodyMetric> {
        return table
            .columns([
                TextColumn.make<BodyMetric>('date').label('Date').date('d/m/Y').sortable(),
                ImageColumn.make<BodyMetric>('photo').label('Photo').state((record: BodyMetric) => (record.photo ? photos.url(record.photo) : null)).imageHeight(48),
                TextColumn.make<BodyMetric>('weight_kg').label('Poids').formatStateUsing(({ record }) => kg(record.weight_kg)),
                TextColumn.make<BodyMetric>('waist_cm').label('Taille').formatStateUsing(({ record }) => (record.waist_cm ? `${record.waist_cm} cm` : '—')),
                TextColumn.make<BodyMetric>('body_fat').label('MG').formatStateUsing(({ record }) => (record.body_fat ? `${record.body_fat} %` : '—')),
                TextColumn.make<BodyMetric>('notes').label('Notes').limit(40).placeholder(''),
            ])
            .defaultSort('date', 'desc')
            .groupedBulkActions([DeleteBulkAction.make()]);
    }
}
