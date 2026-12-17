import { Model } from '@navette-js/database';

/** A report of objectionable content (src/reports.ts). */
export class Report extends Model {
    static tableName = 'reports';
    declare id: number;
    declare kind: 'profile' | 'coach';
    declare target_user_id: number;
    declare target: string;
    declare reason: string;
    declare text: string | null;
    declare snapshot: string | null;
    declare reporter_user_id: number | null;
    declare status: 'open' | 'done';
    declare created_at: string;
    declare handled_at: string | null;
    // Read with the list (ReportResource).
    declare target_name?: string | null;
    declare target_email?: string | null;
    declare reporter_name?: string | null;
}
