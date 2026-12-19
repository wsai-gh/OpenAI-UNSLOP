import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.WSAI_DATA_DIR || path.join(os.homedir(), '.wsai-chrome'));
const TOKEN_PATH = path.join(DATA_DIR, 'bridge-token');

export const PORT = Number(process.env.WSAI_PORT || 17373);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('WSAI_PORT must be an integer between 1 and 65535.');
}
export const HOST = '127.0.0.1';
export const DEFAULT_TIMEOUT_MS = 30_000;
export const TOKEN_FILE = TOKEN_PATH;

export function loadOrCreateToken() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(TOKEN_PATH, crypto.randomBytes(32).toString('hex'), {
      encoding: 'utf8', mode: 0o600, flag: 'wx',
    });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const token = fs.readFileSync(TOKEN_PATH, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid bridge-token file. Remove it to pair again.');
  return token;
}
