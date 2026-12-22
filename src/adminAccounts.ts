// What an administrator does to an account from the Comptes page, without any email being sent: create it, give it a new
// password, confirm its address, remove its two-factor authentication, suspend it.
import { randomInt } from 'node:crypto';
import { ObjectionAdapter } from '@navette-js/database';
import { hashPassword } from '@navette-js/panels';
import { setAiAccess } from './aiAccess.ts';
import { currentUserId } from './context.ts';
import { db } from './database.ts';
import { deleteAccount } from './erase.ts';
import { now } from './gym.ts';
import { User } from './models/User.ts';

export const MIN_PASSWORD = 8;

/** A password easy to read out or copy by hand: 12 characters in 3 groups, without the ones that look alike (0/O, 1/l). */
export function suggestPassword(): string {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const group = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
    return [group(), group(), group()].join('-');
}

/** Whether another administrator could still manage the accounts without this one. */
async function hasOtherAdmin(userId: number): Promise<boolean> {
    return Boolean(await db('users').where('role', 'admin').whereNull('suspended_at').whereNot('id', userId).first('id'));
}

/** Why this account cannot become a plain user, or null. */
export async function demotionBlocker(userId: number): Promise<string | null> {
    const user = await db('users').where('id', userId).first('role');
    if (user?.role !== 'admin' || await hasOtherAdmin(userId)) return null;
    return 'C\'est le seul administrateur : donne d\'abord ce rôle à un autre compte.';
}

/** Why this account cannot be suspended, or null. */
export async function suspensionBlocker(userId: number): Promise<string | null> {
    if (userId === currentUserId()) return 'Tu ne peux pas suspendre ton propre compte.';
    return demotionBlocker(userId);
}

/** Signs the account's phones out (their tokens are erased); they sign in again with the current password. */
export async function disconnectPhones(userId: number): Promise<number> {
    return db('api_tokens').where('user_id', userId).delete();
}

export async function setPassword(userId: number, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD) throw new Error(`Le mot de passe doit avoir au moins ${MIN_PASSWORD} caractères.`);
    await db('users').where('id', userId).update({ password: await hashPassword(password), updated_at: now() });
}

/** Confirms the address in place of the link sent by email, or asks for that confirmation again. */
export async function setEmailVerified(userId: number, verified: boolean): Promise<void> {
    await db('users').where('id', userId).update({ email_verified_at: verified ? now() : null, updated_at: now() });
}

export async function hasTwoFactor(userId: number): Promise<boolean> {
    const user = await db('users').where('id', userId).first('app_authentication_secret', 'has_email_authentication');
    return Boolean(user?.app_authentication_secret || user?.has_email_authentication || await db('security_keys').where('user_id', userId).first('id'));
}

/** For someone who lost their phone or key, or no longer gets the codes by email: the password alone signs in again. */
export async function removeTwoFactor(userId: number): Promise<void> {
    await db.transaction(async (trx) => {
        await trx('users').where('id', userId).update({
            app_authentication_secret: null, app_authentication_recovery_codes: null, has_email_authentication: false, updated_at: now(),
        });
        await trx('security_keys').where('user_id', userId).delete();
    });
}

export async function setSuspended(userId: number, suspended: boolean): Promise<void> {
    if (suspended) {
        const blocker = await suspensionBlocker(userId);
        if (blocker) throw new Error(blocker);
    }
    await db('users').where('id', userId).update({ suspended_at: suspended ? now() : null, updated_at: now() });
}

/** The accounts as the Comptes page saves them: passwords hashed, the last administrator kept, every row erased with an account. */
export class AccountAdapter extends ObjectionAdapter<User> {
    constructor() { super(User); }

    async create(data: Record<string, unknown>): Promise<User> {
        const { password, verified, ai_allowed: ai, ...fields } = data;
        const account = await super.create({ ...fields, password: await hashPassword(String(password)), email_verified_at: verified ? now() : null } as any);
        if (ai) await setAiAccess(Number(account.id), true);
        return account;
    }

    async update(key: string | number, data: Record<string, unknown>): Promise<User | null> {
        if (data.role !== undefined && data.role !== 'admin') {
            const blocker = await demotionBlocker(Number(key));
            if (blocker) throw new Error(blocker);
        }
        return super.update(key, data as any);
    }

    async delete(key: string | number): Promise<boolean> {
        try {
            await deleteAccount(Number(key));
            return true;
        } catch (error) {
            console.error('Compte non supprimé :', error);
            return false;
        }
    }

    /** One by one: each account goes with its data and files, and the last administrator stays. */
    async deleteMany(keys: (string | number)[]): Promise<number> {
        let deleted = 0;
        for (const key of keys) if (await this.delete(key)) deleted++;
        return deleted;
    }
}
