import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, DEFAULT_TIMEOUT_MS } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_SHOTS_DIR = path.join(DATA_DIR, 'shots');
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
export const SERVER_VERSION = pkg.version || '0.0.0';

const ACTIONABLE_ROLES = new Set([
  'link', 'button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'switch', 'checkbox', 'radio', 'submit', 'image', 'option',
]);

const TOOLS = [
  'list_tabs',
  'resolve_tab',
  'activate_tab',
  'navigate',
  'back',
  'get_url',
  'snapshot',
  'get_text',
  'find',
  'observe',
  'click',
  'type',
  'press',
  'screenshot',
  'eval',
  'wait',
  'wait_navigation',
  'scroll',
  'close_tab',
  'new_tab',
  'upload_file',
];

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function listTools() {
  return TOOLS;
}

function buildObserve(snap, txt, audit) {
  const tree = Array.isArray(snap?.tree) ? snap.tree : [];
  const controls = tree.slice(0, 60).map((t) => {
    const c = { ref: t.ref, role: t.role, name: t.name };
    if (t.href) c.href = t.href;
    return c;
  });
  const isActionable = (t) =>
    ACTIONABLE_ROLES.has(String(t.role || '')) || t.tag === 'button' || t.tag === 'a';
  const unnamed = tree.filter((t) => isActionable(t) && !String(t.name || '').trim());
  const mailto = tree.filter((t) => String(t.href || '').toLowerCase().startsWith('mailto:'));
  const deadLinks = tree.filter((t) => {
    const h = String(t.href || '').trim().toLowerCase();
    return t.role === 'link' && (h === '#' || h === '' || h.startsWith('javascript:'));
  });
  const issues = [];
  if (unnamed.length) {
    issues.push({
      code: 'unnamed_control',
      count: unnamed.length,
      refs: unnamed.slice(0, 8).map((t) => t.ref),
      message: `${unnamed.length} contrôle(s) actionnable(s) sans libellé accessible`,
    });
  }
  if (mailto.length) {
    issues.push({
      code: 'mailto_action',
      count: mailto.length,
      refs: mailto.slice(0, 8).map((t) => t.ref),
      message: `${mailto.length} action(s) ouvrent un email (mailto:) au lieu d'un vrai parcours`,
    });
  }
  if (deadLinks.length) {
    issues.push({
      code: 'dead_link',
      count: deadLinks.length,
      refs: deadLinks.slice(0, 8).map((t) => t.ref),
      message: `${deadLinks.length} lien(s) sans destination réelle`,
    });
  }

  const lowContrast = (Array.isArray(audit?.lowContrast) ? audit.lowContrast : [])
    .slice()
    .sort((a, b) => (a.ratio || 0) - (b.ratio || 0));
  const sample = (list) => list.slice(0, 5).map((c) => ({ text: c.text, ratio: c.ratio }));
  const paleTitles = lowContrast.filter((c) => c.heading && !c.interactive);
  const ghosts = lowContrast.filter((c) => c.interactive);
  const paleText = lowContrast.filter((c) => !c.heading && !c.interactive);
  if (paleTitles.length) {
    issues.push({
      code: 'low_contrast_title',
      count: paleTitles.length,
      samples: sample(paleTitles),
      message: `${paleTitles.length} titre(s) à contraste insuffisant (WCAG AA)`,
    });
  }
  if (ghosts.length) {
    issues.push({
      code: 'ghost_control',
      count: ghosts.length,
      samples: sample(ghosts),
      message: `${ghosts.length} contrôle(s) fantôme(s) (contraste trop faible)`,
    });
  }
  if (paleText.length) {
    issues.push({
      code: 'low_contrast_text',
      count: paleText.length,
      samples: sample(paleText),
      message: `${paleText.length} texte(s) à contraste insuffisant`,
    });
  }
  const h1 = audit?.headings?.h1;
  if (typeof h1 === 'number' && h1 > 1) {
    issues.push({
      code: 'multiple_h1',
      count: h1,
      message: `${h1} titres H1 sur la page (un seul attendu)`,
    });
  }

  return {
    url: txt?.url || snap?.url || '',
    title: txt?.title || snap?.title || '',
    counts: { controls: tree.length, unnamed: unnamed.length, issues: issues.length },
    controls,
    issues,
    headings: audit?.headings || null,
    text: String(txt?.text || '').slice(0, 1500),
  };
}

function resolveShotPath(requested) {
  if (!requested || requested === true) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return path.join(DEFAULT_SHOTS_DIR, `shot-${stamp}.jpg`);
  }
  const p = String(requested);
  if (path.isAbsolute(p)) return p;
  return path.resolve(ROOT, p);
}

function finalizeScreenshot(data, args = {}) {
  const includeBase64 = args.includeBase64 === true || args.includeBase64 === 'true';
  const wantPath = args.path != null && args.path !== false && args.path !== 'false';
  const save = wantPath || args.save === true || args.save === 'true';

  const out = {
    mime: data.mime,
    bytes: data.bytes ?? Math.floor(((data.base64 || '').length * 3) / 4),
    format: data.format,
  };

  if (save) {
    const filePath = resolveShotPath(args.path);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const buf = Buffer.from(data.base64 || '', 'base64');
    let finalPath = filePath;
    if (!path.extname(finalPath)) {
      finalPath = `${finalPath}.${data.format === 'png' ? 'png' : 'jpg'}`;
    }
    fs.writeFileSync(finalPath, buf);
    out.path = finalPath;
  }

  if (includeBase64 || !save) {
    out.base64 = data.base64;
  }

  return out;
}

function effectiveTimeout(tool, args = {}, timeoutMs) {
  let t = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
  if (tool === 'wait') {
    const ms = Number(args.ms) || 0;
    const waitTo = Number(args.timeoutMs) || 10_000;
    const hasOther = args.selector != null || args.url != null || args.load;
    const need = hasOther ? ms + waitTo : Math.max(ms, waitTo);
    t = Math.max(t, need + 3000, DEFAULT_TIMEOUT_MS);
  }
  if (tool === 'wait_navigation') {
    const waitTo = Number(args.timeoutMs) || 15000;
    t = Math.max(t, waitTo + 3000);
  }
  if (tool === 'upload_file') {
    t = Math.max(t, 60_000);
  }
  if (tool === 'type' && String(args.text || '').length > 2000) {
    t = Math.max(t, 30_000);
  }
  return t;
}

function prepareUploadArgs(args = {}) {
  const out = { ...args };
  if (out.path && !out.base64) {
    const filePath = path.isAbsolute(String(out.path))
      ? String(out.path)
      : path.resolve(ROOT, String(out.path));
    if (!fs.existsSync(filePath)) {
      const err = new Error(`Fichier introuvable: ${filePath}`);
      err.code = 'not_found';
      throw err;
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      const err = new Error(`Pas un fichier: ${filePath}`);
      err.code = 'invalid_args';
      throw err;
    }
    if (stat.size > MAX_UPLOAD_BYTES) {
      const err = new Error(`Fichier trop gros (>${MAX_UPLOAD_BYTES} bytes)`);
      err.code = 'invalid_args';
      throw err;
    }
    out.base64 = fs.readFileSync(filePath).toString('base64');
    if (!out.name) out.name = path.basename(filePath);
    if (!out.mimeType) {
      const ext = path.extname(filePath).toLowerCase();
      out.mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';
    }
    delete out.path;
  }
  if (!out.base64) {
    const err = new Error('path ou base64 requis');
    err.code = 'invalid_args';
    throw err;
  }
  if (!out.ref && !out.selector) {
    const err = new Error('ref ou selector requis pour cibler input[type=file]');
    err.code = 'invalid_args';
    throw err;
  }
  return out;
}

export async function dispatch(hub, tool, tabId, args = {}, timeoutMs) {
  if (!TOOLS.includes(tool)) {
    const err = new Error(`Outil inconnu: ${tool}`);
    err.code = 'unknown_tool';
    throw err;
  }

  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Object.assign(new Error('args must be an object'), { code: 'invalid_args' });
  const hubTimeout = Math.min(120_000, effectiveTimeout(tool, args, timeoutMs));

  if (tool === 'list_tabs') {
    return hub.call('list_tabs', null, args || {}, hubTimeout);
  }

  if (tool === 'resolve_tab') {
    const listed = await hub.call('list_tabs', null, {}, hubTimeout);
    const urlIncludes = args.urlIncludes != null ? String(args.urlIncludes).toLowerCase() : '';
    const titleIncludes = args.titleIncludes != null ? String(args.titleIncludes).toLowerCase() : '';
    const injectableOnly = args.injectableOnly !== false && args.injectableOnly !== 'false';
    const windowId = args.windowId != null && args.windowId !== '' ? Number(args.windowId) : null;
    const activeWindowOnly =
      args.activeWindowOnly === true || args.activeWindowOnly === 'true';
    const focusedWindowId = listed.focusedWindowId ?? null;

    if (!urlIncludes && !titleIncludes) {
      const err = new Error('urlIncludes ou titleIncludes requis');
      err.code = 'invalid_args';
      throw err;
    }
    const matches = (listed.tabs || []).filter((t) => {
      if (args.clientId && t.clientId !== args.clientId) return false;
      if (injectableOnly && !t.injectable) return false;
      if (windowId != null && Number.isFinite(windowId) && t.windowId !== windowId) return false;
      if (
        activeWindowOnly &&
        ((focusedWindowId != null && t.windowId !== focusedWindowId) ||
          (focusedWindowId == null && !t.focusedWindow))
      ) {
        return false;
      }
      const url = String(t.url || '').toLowerCase();
      const title = String(t.title || '').toLowerCase();
      if (urlIncludes && !url.includes(urlIncludes)) return false;
      if (titleIncludes && !title.includes(titleIncludes)) return false;
      return true;
    });
    const preferred =
      matches.find((t) => t.active && t.focusedWindow) ||
      matches.find((t) => t.focusedWindow) ||
      matches.find((t) => t.active) ||
      matches[0] ||
      null;
    return {
      tab: preferred,
      matches,
      count: matches.length,
      focusedWindowId,
    };
  }

  if (tool === 'new_tab') {
    return hub.call('new_tab', null, args || {}, hubTimeout);
  }

  if (tabId == null && tool !== 'list_tabs' && tool !== 'resolve_tab' && tool !== 'new_tab') {
    const err = new Error('tabId requis');
    err.code = 'invalid_args';
    throw err;
  }

  if (tool === 'observe') {
    const [snap, txt, audit] = await Promise.all([
      hub.call('snapshot', tabId, { clientId: args.clientId, interactive: true, viewportOnly: false }, hubTimeout),
      hub.call('get_text', tabId, { clientId: args.clientId, maxLen: 2000 }, hubTimeout),
      hub.call('audit', tabId, { clientId: args.clientId }, hubTimeout).catch(() => null),
    ]);
    return buildObserve(snap, txt, audit);
  }

  let callArgs = args || {};
  if (tool === 'upload_file') {
    callArgs = prepareUploadArgs(args || {});
  }

  const data = await hub.call(tool, tabId, callArgs, hubTimeout);

  if (tool === 'screenshot') {
    return finalizeScreenshot(data, args || {});
  }

  return data;
}
