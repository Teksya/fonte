import { Model } from '@navette-js/database';

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

export class User extends Model {
    static tableName = 'users';
    declare id: number;
    declare name: string;
    declare email: string;
    declare role: string;
    declare ai_allowed: boolean;
    declare ai_requested_at: string | null;
    declare email_verified_at: string | null;
    declare suspended_at: string | null;
    $beforeInsert(): void { (this as any).created_at = (this as any).updated_at = now(); }
    $beforeUpdate(): void { (this as any).updated_at = now(); }
}
