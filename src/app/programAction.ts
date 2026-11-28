// "Ready-made program" action, shared by the routines list, the workout start screen and "Mes données".
import { Action } from '@navette-js/actions';
import { Radio, Toggle } from '@navette-js/forms';
import { Notification } from '@navette-js/panels';
import { Text } from '@navette-js/schemas';
import { e, raw } from '@navette-js/support';
import { describeProgram, installProgram, ProgramKind } from '../programs.ts';

export function programAction(name = 'installProgram', after?: () => Promise<void> | void): Action {
    return Action.make(name).label('Programmes tout faits').icon('o-rectangle-stack').color('gray')
        .modalHeading('Choisir un programme')
        .modalDescription('Ses séances s\'ajoutent à ta rotation : la page Séance te propose ensuite la suivante à chaque fois.')
        .modalWidth('2xl')
        .schema([
            Radio.make('program').label('Programme').options(ProgramKind).required().live(),
            Text.make(({ get }: any) => (get('program') ? raw(describeProgram(get('program')).map((line) => e(line)).join('<br>')) : 'Choisis un programme pour voir ses séances.'))
                .size('sm').color('gray'),
            Toggle.make('replace').label('Remplacer mes séances types actuelles').default(true)
                .helperText('Elles sont archivées, pas supprimées : tu peux les restaurer depuis « Séances types › Archivées ».'),
        ])
        .modalSubmitActionLabel('Utiliser ce programme')
        .action(async ({ data }) => {
            const r = await installProgram(data.program as ProgramKind, Boolean(data.replace));
            Notification.make().success().title(`Programme ajouté : ${r.routines.join(', ')}`)
                .body(r.archived ? `${r.archived} ancienne(s) séance(s) type archivée(s).` : 'Ajouté à la suite de ta rotation.').send();
            await after?.();
        });
}
