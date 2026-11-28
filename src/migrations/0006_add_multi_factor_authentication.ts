import type { Knex } from '@navette-js/database';
import { multiFactorAuthenticationSchema } from '@navette-js/panels';

// Two-factor authentication: authenticator app secret and recovery codes (users table), and a security_keys table.
export async function up(db: Knex): Promise<void> {
    await multiFactorAuthenticationSchema(db);
}
