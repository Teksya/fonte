// Imported first by every test file: test settings, set before the application modules read them.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'navette-test-'));
// A throwaway SQLite database, created by the migrations (each test file gets its own).
process.env.DB_CONNECTION = 'sqlite';
process.env.DB_DATABASE = join(directory, 'database.sqlite');
process.env.APP_KEY ??= 'test-key-not-a-secret';
process.env.MAIL_LOG = join(directory, 'mail.log');
process.env.BACKUP_DIR = join(directory, 'backups');
process.env.PHOTO_DIR = join(directory, 'photos');
process.env.AVATAR_DIR = join(directory, 'avatars');
