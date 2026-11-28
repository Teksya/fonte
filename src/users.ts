// Users of every panel. Panels share one session (signing into one signs into the others), so they share this provider;
// each panel's `canAccess()` decides who may enter it.
import { knexAuthProvider } from '@navette-js/panels';
import { db } from './database.ts';

export const users = knexAuthProvider((table) => db(table));
