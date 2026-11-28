// "Mes données": history export / import (Fonte, Strong, Hevy) and full personal backup / restore.
import { readFile } from 'node:fs/promises';
import { Action } from '@navette-js/actions';
import { FileUpload, Select, Toggle, type FileUploadEntry } from '@navette-js/forms';
import { Notification, Page } from '@navette-js/panels';
import { Actions, Callout, Section, UnorderedList, type Schema } from '@navette-js/schemas';
import { parseBackup, restoreBackup } from '../../backup.ts';
import { ImportSource } from '../../enums.ts';
import { importHistoryCsv, type ImportFormat } from '../../history.ts';
import { programAction } from '../programAction.ts';

/** Text of the file sent through a FileUpload field with storeFiles(false). */
async function uploadedText(value: unknown): Promise<string> {
    const entry = ([value].flat() as FileUploadEntry[]).find((item) => item && 'file' in item);
    if (!entry || !('file' in entry)) throw new Error('Choisis un fichier.');
    return readFile(entry.file.path, 'utf8');
}

const fail = (title: string, error: unknown) => Notification.make().danger().title(title).body(error instanceof Error ? error.message : String(error)).send();

export class Donnees extends Page {
    static slug = 'donnees';
    static title = 'Mes données';
    static navigationIcon = 'o-circle-stack';
    static navigationGroup = 'Réglages';
    static navigationSort = 2;

    contentSchema(schema: Schema): Schema {
        return schema.components([
            Section.make('Historique')
                .icon('o-table-cells')
                .description('Toutes tes séances terminées, une ligne par série : à ouvrir dans Excel, Numbers ou Google Sheets. Tu peux aussi reprendre ton historique d\'une autre application.')
                .schema([
                    Actions.make([
                        Action.make('exportHistory').label('Exporter l\'historique (CSV)').icon('o-arrow-down-tray').url('/api/export/historique.csv'),
                        Action.make('importHistory').label('Importer un historique').icon('o-arrow-up-tray').color('gray')
                            .modalHeading('Importer un historique')
                            .modalDescription('Les séances déjà présentes (même date et heure) sont ignorées : tu peux importer deux fois le même fichier sans doublon. Les exercices inconnus sont créés.')
                            .schema([
                                FileUpload.make('file').label('Fichier CSV').required().storeFiles(false)
                                    .acceptedFileTypes(['text/csv', 'text/plain']).maxSize(10240),
                                Select.make('format').label('Application d\'origine').options(ImportSource).default('auto').required(),
                                Toggle.make('pounds').label('Les charges sont en livres (lb)').helperText('Converties en kg à l\'import.'),
                            ])
                            .modalSubmitActionLabel('Importer')
                            .action(async ({ data }) => {
                                try {
                                    const r = await importHistoryCsv(await uploadedText(data.file), (data.format ?? 'auto') as ImportFormat, Boolean(data.pounds));
                                    const created = r.exercises.length ? ` ${r.exercises.length} exercice(s) créé(s) : ${r.exercises.slice(0, 6).join(', ')}${r.exercises.length > 6 ? '…' : ''}.` : '';
                                    const skipped = r.skipped ? ` ${r.skipped} séance(s) déjà présente(s) ignorée(s).` : '';
                                    Notification.make().success().title(`${r.workouts} séance(s) importée(s)`).body(`${r.sets} séries (format ${ImportSource.getLabel(r.format)}).${created}${skipped}`).send();
                                } catch (error) { fail('Import impossible', error); }
                            }),
                    ]).key('historyActions'),
                ]),
            Section.make('Sauvegarde')
                .icon('o-shield-check')
                .description('Un fichier avec tout ton compte : exercices, séances types, historique, mesures et conversations avec le coach. Garde-le en lieu sûr (Drive, iCloud…) pour tout retrouver, même sur un autre compte.')
                .schema([
                    Actions.make([
                        Action.make('downloadBackup').label('Télécharger ma sauvegarde').icon('o-arrow-down-tray').url('/api/export/sauvegarde.json'),
                        Action.make('restoreBackup').label('Restaurer une sauvegarde').icon('o-arrow-path').color('danger')
                            .modalHeading('Restaurer une sauvegarde ?')
                            .modalDescription('Toutes les données actuelles du compte sont remplacées par celles du fichier. Une copie de tes données actuelles est gardée sur le serveur au cas où.')
                            .schema([FileUpload.make('file').label('Fichier de sauvegarde (.json)').required().storeFiles(false).acceptedFileTypes(['application/json', 'text/plain']).maxSize(51200)])
                            .modalSubmitActionLabel('Remplacer mes données')
                            .action(async ({ data }) => {
                                try {
                                    const r = await restoreBackup(parseBackup(await uploadedText(data.file)));
                                    Notification.make().success().title('Sauvegarde restaurée').body(`${r.workouts} séance(s), ${r.sets} série(s), ${r.routines} séance(s) type, ${r.exercises} exercice(s).`).send();
                                } catch (error) { fail('Restauration impossible', error); }
                            }),
                    ]).key('backupActions'),
                    Callout.make('Sauvegarde automatique')
                        .description('Le serveur copie aussi toute la base chaque jour et garde les 14 dernières copies.')
                        .icon('o-clock').color('gray'),
                ]),
            Section.make('Programmes tout faits')
                .icon('o-rectangle-stack')
                .description('Remplace ou complète ta rotation par un programme classique, prêt à suivre. Les charges se règlent seules dès tes premières séances.')
                .schema([
                    UnorderedList.make(['Full body débutant, poids du corps, Haut / Bas, Push / Pull / Legs, Force 5×5.', 'Tes anciennes séances types sont archivées (pas supprimées) si tu choisis de les remplacer.']).columns(1).size('sm'),
                    Actions.make([programAction()]).key('programActions'),
                ]),
        ]);
    }
}
