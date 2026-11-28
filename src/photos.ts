// Progress photos: private files (storage/photos), only served to their owner through signed, temporary URLs.
import path from 'node:path';
import { LocalFileStorage } from '@navette-js/forms';
import { mine } from './database.ts';
import { currentUserId } from './context.ts';

export const photos = new LocalFileStorage(path.resolve(process.env.PHOTO_DIR ?? 'storage/photos'), '/photos', {
    visibility: 'private',
    key: process.env.APP_KEY ?? 'test-key-not-a-secret',
});

/** Express guard of /photos: the signed URL is not enough, the photo must belong to a measurement of the signed-in user. */
export async function ownsPhoto(requestPath: string): Promise<boolean> {
    if (currentUserId() === null) return false;
    let key: string;
    try { key = decodeURIComponent(requestPath).replace(/^\/+/, ''); } catch { return false; }
    return Boolean(key && await mine('body_metrics').where('photo', key).first('id'));
}

/** First and latest measurements with a photo, for the before/after comparison. */
export async function beforeAfter() {
    const rows: any[] = await mine('body_metrics').whereNotNull('photo').orderBy('date').select('date', 'weight_kg', 'photo');
    if (rows.length < 2) return null;
    return { before: rows[0], after: rows[rows.length - 1], count: rows.length };
}
