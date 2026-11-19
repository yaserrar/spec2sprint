import 'server-only';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from './env';

/**
 * Encryption for secrets stored in the database (the Jira API token):
 * AES-256-GCM. The key is SECRET_KEY (64 hex characters) when set, else a
 * random key created once in data/.secret-key, next to the database and,
 * like it, never committed. Losing the key only means entering the token again.
 */
const PREFIX = 'v1';

let cached: Buffer | null = null;

function key(): Buffer {
  if (cached) return cached;
  if (env.SECRET_KEY) {
    cached = Buffer.from(env.SECRET_KEY, 'hex');
    return cached;
  }
  const file = path.join(process.cwd(), 'data', '.secret-key');
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  cached = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  return cached;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [PREFIX, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

/** Null when the value can't be read back (another key, or tampered with). */
export function decrypt(stored: string): string | null {
  const [prefix, iv, tag, data] = stored.split(':');
  if (prefix !== PREFIX || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
