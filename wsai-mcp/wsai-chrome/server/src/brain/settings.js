import fs from 'node:fs';
import { DATA_DIR } from '../config.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listProvidersPublic, validateKey, getProvider } from './providers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

function emptySettings() {
  return {
    mode: 'cloud', // 'local' | 'cloud'
    localPath: 'api', // 'api' | 'cursor' — only when mode=local
    activeProviderId: null,
    model: null,
    baseUrlOverride: null,
    keys: {}, // providerId -> { key, validatedAt, label }
    updatedAt: null,
  };
}

function readRaw() {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) return emptySettings();
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    return { ...emptySettings(), ...raw, keys: raw.keys || {} };
  } catch {
    return emptySettings();
  }
}

function writeRaw(settings) {
  fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
  const next = { ...settings, updatedAt: Date.now() };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  return next;
}

export function getSettingsPublic() {
  const s = readRaw();
  const keys = {};
  for (const [id, entry] of Object.entries(s.keys || {})) {
    keys[id] = {
      present: !!(entry && entry.key),
      validatedAt: entry?.validatedAt || null,
      hint: entry?.key ? 'configured' : null,
    };
  }
  return {
    mode: s.mode,
    localPath: s.localPath,
    activeProviderId: s.activeProviderId,
    model: s.model,
    baseUrlOverride: s.baseUrlOverride,
    keys,
    providers: listProvidersPublic(),
    ready: isBrainReady(s),
    updatedAt: s.updatedAt,
  };
}

export function isBrainReady(s = readRaw()) {
  if (s.mode === 'local' && s.localPath === 'cursor') return true;
  const id = s.activeProviderId;
  if (!id) return false;
  return !!(s.keys?.[id]?.key);
}

export function getActiveCredentials() {
  const s = readRaw();
  if (s.mode === 'local' && s.localPath === 'cursor') {
    return { mode: 'cursor', ready: true };
  }
  const id = s.activeProviderId;
  if (!id || !s.keys?.[id]?.key) {
    const err = new Error('Configure un provider et une clé API (onglet Réglages).');
    err.code = 'brain_not_ready';
    throw err;
  }
  const provider = getProvider(id);
  return {
    mode: s.mode,
    providerId: id,
    apiKey: s.keys[id].key,
    model: s.model || provider?.defaultModel,
    baseUrlOverride: s.baseUrlOverride || (id === 'local' ? s.baseUrlOverride : null),
    ready: true,
  };
}

export function setMode({ mode, localPath }) {
  const s = readRaw();
  if (mode === 'local' || mode === 'cloud') s.mode = mode;
  if (localPath === 'api' || localPath === 'cursor') s.localPath = localPath;
  if (s.mode === 'local' && s.localPath === 'api' && !s.activeProviderId) {
    s.activeProviderId = 'local';
  }
  writeRaw(s);
  return getSettingsPublic();
}

export function setActiveProvider({ providerId, model, baseUrlOverride }) {
  const s = readRaw();
  if (providerId) {
    if (!getProvider(providerId)) {
      throw Object.assign(new Error('Provider inconnu'), { code: 'invalid_args' });
    }
    s.activeProviderId = providerId;
  }
  if (model != null) s.model = model || null;
  if (baseUrlOverride != null) s.baseUrlOverride = baseUrlOverride || null;
  writeRaw(s);
  return getSettingsPublic();
}

export async function saveAndValidateKey({ providerId, apiKey, baseUrlOverride, activate = true }) {
  if (!getProvider(providerId)) {
    throw Object.assign(new Error('Provider inconnu'), { code: 'invalid_args' });
  }
  const base = baseUrlOverride != null ? baseUrlOverride : readRaw().baseUrlOverride;
  const result = await validateKey(providerId, apiKey, base);
  const s = readRaw();
  s.keys[providerId] = {
    key: String(apiKey).trim(),
    validatedAt: Date.now(),
    label: getProvider(providerId).label,
  };
  if (baseUrlOverride != null) s.baseUrlOverride = baseUrlOverride || null;
  if (activate) {
    s.activeProviderId = providerId;
    if (!s.model) s.model = getProvider(providerId).defaultModel;
  }
  writeRaw(s);
  return { ...result, settings: getSettingsPublic() };
}

export function deleteKey(providerId) {
  const s = readRaw();
  delete s.keys[providerId];
  if (s.activeProviderId === providerId) s.activeProviderId = null;
  writeRaw(s);
  return getSettingsPublic();
}

export { SETTINGS_PATH };
