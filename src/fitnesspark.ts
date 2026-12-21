// Fitness Park integration: proxy to the Fitness Park API (login, token refresh, QR credentials).
// The server talks to Fitness Park on behalf of the signed-in Fonte account: its Node fetch goes
// through the CloudFront WAF that blocks non-OkHttp fingerprints (Python, iOS URLSession).
// Credentials are stored encrypted in user_settings; the QR itself is computed client-side (HMAC-SHA256).
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { currentUserId, uid } from './context.ts';
import { db } from './database.ts';
import { apiGuard } from './tokens.ts';

const router = express.Router();
router.use(apiGuard(currentUserId));
router.use(express.json());

const FP_BASE = 'https://api-bom.fitnesspark.fr';
const FP_APP_VERSION = '13.8.0';
const FP_USER_AGENT = 'okhttp/4.12.0';

type Row = Record<string, any>;
const fail = (res: Response, status: number, error: string) => { res.status(status).json({ error }); };

// Encryption of the Fitness Park password at rest (AES-256-GCM, key derived from APP_KEY).
const deriveKey = () => createHash('sha256').update(process.env.APP_KEY ?? '').digest();

function encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv);
    const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decrypt(data: string): string {
    const buf = Buffer.from(data, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const encrypted = buf.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv);
    decipher.setAuthTag(tag);
    return decipher.update(encrypted) + decipher.final('utf8');
}

const save = (userId: number, key: string, value: string) =>
    db('user_settings').insert({ user_id: userId, key, value }).onConflict(['user_id', 'key']).merge();

async function getSetting(key: string): Promise<string | null> {
    const row = await db('user_settings').where({ user_id: uid(), key }).first('value');
    return row?.value ?? null;
}

async function fpFetch(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<globalThis.Response> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': FP_USER_AGENT,
        'X-App-Version': FP_APP_VERSION,
        'X-App-OS': 'Android',
        'X-App-OS-Version': '13',
        'Accept-Language': 'fr-FR',
    };
    if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
    return fetch(`${FP_BASE}/${path}`, {
        method: options.method ?? (options.body ? 'POST' : 'GET'),
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
    });
}

async function getStoredTokens(): Promise<{ token: string; refreshToken: string; expiresAt: number } | null> {
    const raw = await getSetting('fp_tokens');
    if (!raw) return null;
    try { return JSON.parse(decrypt(raw)); } catch { return null; }
}

async function saveTokens(token: string, refreshToken: string, expiresIn: number): Promise<void> {
    const data = { token, refreshToken, expiresAt: Date.now() + expiresIn * 1000 };
    await save(uid(), 'fp_tokens', encrypt(JSON.stringify(data)));
}

async function getFpToken(): Promise<string | null> {
    const stored = await getStoredTokens();
    if (!stored) return null;
    if (stored.expiresAt > Date.now() + 60_000) return stored.token;
    // Refresh.
    try {
        const res = await fpFetch(`token/refresh?refresh_token=${encodeURIComponent(stored.refreshToken)}`, { method: 'POST' });
        if (!res.ok) return null;
        const data = await res.json() as { token?: string; refresh_token?: string; expires_in?: number };
        if (data.token && data.refresh_token) {
            await saveTokens(data.token, data.refresh_token, data.expires_in ?? 3600);
            return data.token;
        }
    } catch { /* refresh failed */ }
    return null;
}

// POST /api/ios/fitnesspark/connect — login to Fitness Park.
router.post('/connect', async (req: Request, res: Response) => {
    const email = String(req.body?.email ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!email || !password) { fail(res, 422, 'Email et mot de passe requis.'); return; }
    try {
        const fpRes = await fpFetch('login/contact', { body: { email, password } });
        if (!fpRes.ok) {
            const err = await fpRes.json().catch(() => ({})) as Row;
            fail(res, fpRes.status === 401 ? 401 : 502, err.error ?? err.message ?? 'Identifiants Fitness Park refusés.');
            return;
        }
        const auth = await fpRes.json() as { token?: string; refresh_token?: string; expires_in?: number };
        if (!auth.token || !auth.refresh_token) { fail(res, 502, 'Réponse inattendue de Fitness Park.'); return; }
        await saveTokens(auth.token, auth.refresh_token, auth.expires_in ?? 3600);
        await save(uid(), 'fp_email', email);
        await save(uid(), 'fp_password', encrypt(password));
        // Fetch QR credentials immediately.
        const meRes = await fpFetch('api/me', { token: auth.token });
        if (!meRes.ok) { fail(res, 502, 'Impossible de récupérer le profil Fitness Park.'); return; }
        const me = await meRes.json() as Row;
        const identificatorId = me.identificator_id ?? me.identificatorId;
        if (!identificatorId) { fail(res, 502, 'Pas d\'identifiant QR trouvé sur le profil.'); return; }
        const idRes = await fpFetch(`api/identificator/${identificatorId}`, { token: auth.token });
        if (!idRes.ok) { fail(res, 502, 'Impossible de récupérer les données du QR.'); return; }
        const idData = await idRes.json() as Row;
        const number = idData.number ?? '';
        const externalId = String(idData.external_id ?? idData.externalId ?? '');
        if (!number || !externalId) { fail(res, 502, 'Données QR incomplètes.'); return; }
        await save(uid(), 'fp_number', number);
        await save(uid(), 'fp_external_id', externalId);
        res.json({ connected: true, externalId });
    } catch (error) {
        console.error('Fitness Park connect:', error);
        fail(res, 502, 'Erreur de connexion à Fitness Park.');
    }
});

// GET /api/ios/fitnesspark/qr — returns number + externalId for client-side QR generation.
router.get('/qr', async (_req: Request, res: Response) => {
    const number = await getSetting('fp_number');
    const externalId = await getSetting('fp_external_id');
    if (!number || !externalId) { fail(res, 404, 'Pas connecté à Fitness Park.'); return; }
    res.json({ number, externalId });
});

// POST /api/ios/fitnesspark/import — store number + externalId directly (no Fitness Park call).
// The QR only needs these two values; this avoids the CloudFront WAF that blocks server-side login.
router.post('/import', async (req: Request, res: Response) => {
    const number = String(req.body?.number ?? '').trim();
    const externalId = String(req.body?.externalId ?? req.body?.external_id ?? '').trim();
    if (!number || !externalId) { fail(res, 422, 'number et externalId requis.'); return; }
    await save(uid(), 'fp_number', number);
    await save(uid(), 'fp_external_id', externalId);
    res.json({ connected: true, externalId });
});

// GET /api/ios/fitnesspark/status — connected or not.
router.get('/status', async (_req: Request, res: Response) => {
    const email = await getSetting('fp_email');
    const number = await getSetting('fp_number');
    const externalId = await getSetting('fp_external_id');
    res.json({ connected: Boolean(number && externalId), email: email ?? null });
});

// DELETE /api/ios/fitnesspark — disconnect.
router.delete('/', async (_req: Request, res: Response) => {
    const userId = uid();
    for (const key of ['fp_tokens', 'fp_email', 'fp_password', 'fp_number', 'fp_external_id']) {
        await db('user_settings').where({ user_id: userId, key }).delete();
    }
    res.json({ connected: false });
});

export const fitnessParkApi = router;

// ---------- Helpers for the Navette page (Salle.ts) ----------

const getSettingFor = async (userId: number, key: string): Promise<string | null> => {
    const row = await db('user_settings').where({ user_id: userId, key }).first('value');
    return row?.value ?? null;
};

const saveFor = (userId: number, key: string, value: string) =>
    db('user_settings').insert({ user_id: userId, key, value }).onConflict(['user_id', 'key']).merge();

export async function fpStatus(userId: number): Promise<{ connected: boolean; email: string | null }> {
    const email = await getSettingFor(userId, 'fp_email');
    const number = await getSettingFor(userId, 'fp_number');
    const externalId = await getSettingFor(userId, 'fp_external_id');
    return { connected: Boolean(number && externalId), email: email ?? null };
}

export async function fpImport(userId: number, number: string, externalId: string): Promise<void> {
    const n = number.trim(), e = externalId.trim();
    if (!n || !e) throw new Error('number et externalId requis.');
    await saveFor(userId, 'fp_number', n);
    await saveFor(userId, 'fp_external_id', e);
}

export async function fpQRCredentials(userId: number): Promise<{ number: string; externalId: string } | null> {
    const number = await getSettingFor(userId, 'fp_number');
    const externalId = await getSettingFor(userId, 'fp_external_id');
    if (!number || !externalId) return null;
    return { number, externalId };
}

export async function fpConnect(userId: number, email: string, password: string): Promise<void> {
    const fpRes = await fpFetch('login/contact', { body: { email, password } });
    if (!fpRes.ok) {
        const bodyText = await fpRes.text().catch(() => '');
        const isWaf = /ERROR: The request could not be satisfied|cloudfront|Request blocked/i.test(bodyText);
        console.error(`[fitnesspark] login/contact -> HTTP ${fpRes.status}${isWaf ? ' (WAF CloudFront bloque l\'IP du serveur)' : ''} ; corps: ${bodyText.slice(0, 300)}`);
        let parsed: Row = {};
        try { parsed = JSON.parse(bodyText); } catch { /* HTML WAF page */ }
        if (isWaf) throw new Error(`Fitness Park bloque ce serveur (WAF, HTTP ${fpRes.status}). Utilise l'import manuel.`);
        throw new Error(parsed.error ?? parsed.message ?? `Identifiants Fitness Park refusés (HTTP ${fpRes.status}).`);
    }
    const auth = await fpRes.json() as { token?: string; refresh_token?: string; expires_in?: number };
    if (!auth.token || !auth.refresh_token) throw new Error('Réponse inattendue de Fitness Park.');
    const data = { token: auth.token, refreshToken: auth.refresh_token, expiresAt: Date.now() + (auth.expires_in ?? 3600) * 1000 };
    await saveFor(userId, 'fp_tokens', encrypt(JSON.stringify(data)));
    await saveFor(userId, 'fp_email', email);
    await saveFor(userId, 'fp_password', encrypt(password));
    const meRes = await fpFetch('api/me', { token: auth.token });
    if (!meRes.ok) throw new Error('Impossible de récupérer le profil Fitness Park.');
    const me = await meRes.json() as Row;
    const identificatorId = me.identificator_id ?? me.identificatorId;
    if (!identificatorId) throw new Error('Pas d\'identifiant QR trouvé sur le profil.');
    const idRes = await fpFetch(`api/identificator/${identificatorId}`, { token: auth.token });
    if (!idRes.ok) throw new Error('Impossible de récupérer les données du QR.');
    const idData = await idRes.json() as Row;
    const number = idData.number ?? '';
    const externalId = String(idData.external_id ?? idData.externalId ?? '');
    if (!number || !externalId) throw new Error('Données QR incomplètes.');
    await saveFor(userId, 'fp_number', number);
    await saveFor(userId, 'fp_external_id', externalId);
}

export async function fpDisconnect(userId: number): Promise<void> {
    for (const key of ['fp_tokens', 'fp_email', 'fp_password', 'fp_number', 'fp_external_id']) {
        await db('user_settings').where({ user_id: userId, key }).delete();
    }
}
