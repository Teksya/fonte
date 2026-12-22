// API tokens (the iPhone app): who a request comes from. A request to /api/... carrying `Authorization: Bearer <token>`
// acts as the token's account; any other request as the account signed in to the panel (session cookie).
import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ensureCatalog } from './accounts.ts';
import { withUser } from './context.ts';
import { db } from './database.ts';
import { now } from './gym.ts';
import { loadSettings } from './settings.ts';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Creates a token for an account; only its hash is kept, the token itself is shown once. */
export async function createToken(userId: number, name = 'iPhone'): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await db('api_tokens').insert({ user_id: userId, token_hash: hashToken(token), name: name.slice(0, 120), created_at: now(), last_used_at: null });
    return token;
}

/** The token and its account, or null when it is unknown (revoked, account deleted). */
export async function findToken(token: string): Promise<{ id: number; userId: number } | null> {
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return null;
    const row = await db('api_tokens').join('users', 'users.id', 'api_tokens.user_id')
        .where('api_tokens.token_hash', hashToken(token)).whereNull('users.suspended_at').first('api_tokens.id', 'api_tokens.user_id', 'api_tokens.last_used_at');
    if (!row) return null;
    // Last use, at most once a minute (a write per request would be wasted).
    const stamp = now();
    if (!row.last_used_at || Date.parse(String(row.last_used_at).replace(' ', 'T') + 'Z') < Date.now() - 60_000) {
        await db('api_tokens').where('id', row.id).update({ last_used_at: stamp });
    }
    return { id: Number(row.id), userId: Number(row.user_id) };
}

export async function revokeToken(id: number): Promise<void> {
    await db('api_tokens').where('id', id).delete();
}

/** The token a request was authenticated with (its id), or null for a cookie request. */
const tokens = new WeakMap<Request, number>();
export const tokenOf = (req: Request): number | null => tokens.get(req) ?? null;

/** `Authorization: Bearer <token>`: the token, or null without such a header. */
export function bearerOf(req: Request): string | null {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
    return match ? match[1].trim() : null;
}

/**
 * Sets the user of each request (see `withUser()`): from a bearer token on /api/..., from the panel's session otherwise.
 * A bearer token that is not valid gives no user (401 on the API), never the cookie's account.
 */
export function userMiddleware(cookieUser: (req: Request) => Promise<{ id: unknown } | null>): RequestHandler {
    return async (req: Request, _res: Response, next: NextFunction) => {
        let userId: number | null = null;
        try {
            const bearer = req.path.startsWith('/api/') ? bearerOf(req) : null;
            if (bearer !== null) {
                const token = await findToken(bearer);
                if (token) {
                    userId = token.userId;
                    tokens.set(req, token.id);
                }
            } else {
                const user = await cookieUser(req);
                userId = user ? Number(user.id) : null;
            }
            if (userId !== null) {
                await ensureCatalog(userId);
                await loadSettings(userId);
            }
        } catch (error) {
            next(error);
            return;
        }
        withUser(userId, next);
    };
}

/**
 * The API's protection: a user is required (401); a write sent with the session cookie must come from the app's own
 * scripts (JSON and the `X-Muscu: 1` header, which no cross-site form can send). Bearer requests are exempt: browsers
 * never add a bearer token by themselves.
 */
export function apiGuard(userId: () => number | null) {
    return (req: Request, res: Response, next: NextFunction): void => {
        if (userId() === null) { res.status(401).json({ error: 'Non connecté' }); return; }
        if (req.method !== 'GET' && tokenOf(req) === null && (req.get('x-muscu') !== '1' || !req.is('application/json'))) { res.status(403).json({ error: 'Requête refusée' }); return; }
        next();
    };
}
