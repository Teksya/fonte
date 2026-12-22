// Users of every panel. Panels share one session (signing into one signs into the others), so they share this provider;
// each panel's `canAccess()` decides who may enter it.
import { knexAuthProvider, type AuthProvider } from '@navette-js/panels';
import { db } from './database.ts';

const provider = knexAuthProvider((table) => db(table));

const isSuspended = async (id: unknown) => Boolean((await db('users').where('id', Number(id)).first('suspended_at'))?.suspended_at);

/** A suspended account cannot sign in, and its open sessions end at their next request (`find()` runs on each one). */
export const users: AuthProvider = {
    ...provider,
    async attempt(email, password) {
        const user = await provider.attempt(email, password);
        return user && !(await isSuspended(user.id)) ? user : null;
    },
    async find(id) {
        const user = await provider.find(id);
        return user && !(await isSuspended(user.id)) ? user : null;
    },
};
