// The signed-in user of the current request: every query on personal data is filtered on it.
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<{ userId: number | null }>();

/** Used only by the tests, whose pages are mounted without an HTTP request (see `actingAs()` of Navette's testing helpers). */
let fallbackUserId: number | null = null;
export function setFallbackUser(id: number | null): void {
    fallbackUserId = id;
}

/** Runs `fn` as this user (HTTP middleware, background jobs). */
export function withUser<T>(userId: number | null, fn: () => T): T {
    return storage.run({ userId }, fn);
}

export function currentUserId(): number | null {
    const store = storage.getStore();
    return store ? store.userId : fallbackUserId;
}

/** The current user's id; refuses to touch personal data without one. */
export function uid(): number {
    const id = currentUserId();
    if (id === null || id === undefined) throw new Error('Aucun utilisateur connecté');
    return id;
}
