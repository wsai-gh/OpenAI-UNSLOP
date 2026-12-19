import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLocalRequest, checkBearer, isConsoleRequest } from './auth.js';
import { DEFAULT_TIMEOUT_MS, PORT } from './config.js';
import { dispatch, listTools } from './tools.js';
import {
  getSettingsPublic,
  setMode,
  setActiveProvider,
  saveAndValidateKey,
  deleteKey,
} from './brain/settings.js';
import {
  createSession,
  getSessionPublic,
  chat as brainChat,
  go as brainGo,
  setBrief,
  listSessions,
} from './brain/orchestrator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_DIR = path.resolve(__dirname, '../../console');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', (c) => {
      bytes += c.length;
      if (bytes > 20 * 1024 * 1024) {
        chunks.length = 0;
        reject(Object.assign(new Error('Request body exceeds 20 MiB'), { code: 'body_too_large', status: 413 }));
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(Object.assign(new Error('JSON invalide'), { code: 'invalid_args', status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    send(res, 404, { ok: false, error: { code: 'not_found' } });
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const body = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=60',
  });
  res.end(body);
}

function statusFor(code) {
  switch (code) {
    case 'unauthorized':
    case 'brain_not_ready':
    case 'cursor_mode':
      return 401;
    case 'extension_disconnected':
      return 503;
    case 'tab_not_found':
    case 'no_brief':
      return 404;
    case 'cannot_inject':
    case 'invalid_args':
    case 'unknown_tool':
    case 'invalid_key':
      return 422;
    case 'stale_ref':
      return 409;
    case 'timeout':
      return 504;
    case 'navigate_failed':
    case 'llm_error':
      return 502;
    default:
      return 500;
  }
}

export function createHttpHandler(hub) {
  const recent = [];
  const RATE = 100;

  return async (req, res) => {
    if (!isLocalRequest(req)) return send(res, 403, { ok: false, error: { code: 'forbidden' } });
    const url = new URL(req.url || '/', `http://127.0.0.1`);
    const pathName = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    // —— Console static (standalone UI) ——
    if (req.method === 'GET' && (pathName === '/' || pathName === '/app' || pathName === '/app/')) {
      return sendFile(res, path.join(CONSOLE_DIR, 'index.html'));
    }
    if (req.method === 'GET' && pathName.startsWith('/console/')) {
      const rel = pathName.slice('/console/'.length);
      const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
      const target = path.resolve(CONSOLE_DIR, safe);
      if (!target.startsWith(CONSOLE_DIR + path.sep)) return send(res, 403, { ok: false });
      return sendFile(res, target);
    }

    if (req.method === 'GET' && pathName === '/health') {
      return send(res, 200, {
        ...hub.health(),
      });
    }

    if (req.method === 'GET' && pathName === '/pair') {
      // Compat: anciennement renvoyait un token. Maintenant: statut auto-connect.
      if (!isLocalRequest(req)) {
        return send(res, 403, { ok: false, error: { code: 'forbidden' } });
      }
      return send(res, 200, {
        ok: true,
        auto: true,
        port: PORT,
        extensions: hub.liveClients?.()?.length ?? (hub.extensionConnected ? 1 : 0),
      });
    }

    // API locale uniquement (pas de token). Bind déjà sur 127.0.0.1.
    const needsLocal =
      pathName.startsWith('/v1/') ||
      pathName.startsWith('/api/');

    if (needsLocal && !checkBearer(req) && !isConsoleRequest(req)) {
      return send(res, 401, { ok: false, error: { code: 'unauthorized', message: 'Pair the extension or use the bridge token.' } });
    }

    if (needsLocal && !isLocalRequest(req)) {
      return send(res, 403, {
        ok: false,
        error: { code: 'forbidden', message: 'Localhost only' },
      });
    }

    const now = Date.now();
    while (recent.length && now - recent[0] > 1000) recent.shift();
    if (pathName.startsWith('/v1/tools') && req.method === 'POST') {
      if (recent.length >= RATE) {
        return send(res, 429, {
          ok: false,
          error: { code: 'rate_limited', message: 'Trop de requetes' },
        });
      }
      recent.push(now);
    }

    try {
      // —— Brain / console API ——
      if (req.method === 'GET' && pathName === '/api/settings') {
        return send(res, 200, { ok: true, settings: getSettingsPublic() });
      }

      if (req.method === 'POST' && pathName === '/api/settings/mode') {
        const body = await readBody(req);
        return send(res, 200, { ok: true, settings: setMode(body) });
      }

      if (req.method === 'POST' && pathName === '/api/settings/provider') {
        const body = await readBody(req);
        return send(res, 200, { ok: true, settings: setActiveProvider(body) });
      }

      if (req.method === 'POST' && pathName === '/api/settings/key') {
        const body = await readBody(req);
        const result = await saveAndValidateKey(body);
        return send(res, 200, { ok: true, ...result });
      }

      if (req.method === 'DELETE' && pathName.startsWith('/api/settings/key/')) {
        const id = decodeURIComponent(pathName.slice('/api/settings/key/'.length));
        return send(res, 200, { ok: true, settings: deleteKey(id) });
      }

      if (req.method === 'GET' && pathName === '/api/sessions') {
        return send(res, 200, { ok: true, sessions: listSessions() });
      }

      if (req.method === 'POST' && pathName === '/api/sessions') {
        const s = createSession();
        return send(res, 200, { ok: true, session: getSessionPublic(s.id) });
      }

      if (req.method === 'GET' && pathName.startsWith('/api/sessions/')) {
        const id = decodeURIComponent(pathName.slice('/api/sessions/'.length).split('/')[0]);
        return send(res, 200, { ok: true, session: getSessionPublic(id) });
      }

      if (req.method === 'POST' && pathName.match(/^\/api\/sessions\/[^/]+\/chat$/)) {
        const id = decodeURIComponent(pathName.split('/')[3]);
        const body = await readBody(req);
        const session = await brainChat(id, body.message || body.text || '');
        return send(res, 200, { ok: true, session });
      }

      if (req.method === 'POST' && pathName.match(/^\/api\/sessions\/[^/]+\/brief$/)) {
        const id = decodeURIComponent(pathName.split('/')[3]);
        const body = await readBody(req);
        const session = await setBrief(id, body.brief || body);
        return send(res, 200, { ok: true, session });
      }

      if (req.method === 'POST' && pathName.match(/^\/api\/sessions\/[^/]+\/go$/)) {
        const id = decodeURIComponent(pathName.split('/')[3]);
        const session = await brainGo(hub, id);
        return send(res, 200, { ok: true, session });
      }

      // —— Chrome tools (existing) ——
      if (req.method === 'GET' && pathName === '/v1/tools') {
        return send(res, 200, { ok: true, tools: listTools() });
      }

      if (
        req.method === 'POST' &&
        (pathName === '/v1/tools' || pathName.startsWith('/v1/tools/'))
      ) {
        const t0 = Date.now();
        try {
          const body = await readBody(req);
          let tool = body.tool;
          if (pathName.startsWith('/v1/tools/') && pathName !== '/v1/tools/') {
            tool = decodeURIComponent(pathName.slice('/v1/tools/'.length));
          }
          const tabId = body.tabId ?? null;
          const args = body.args ?? {};
          const timeoutMs = body.timeoutMs ?? DEFAULT_TIMEOUT_MS;
          const data = await dispatch(hub, tool, tabId, args, timeoutMs);
          return send(res, 200, {
            ok: true,
            id: `http_${t0}`,
            tool,
            data,
            ms: Date.now() - t0,
          });
        } catch (e) {
          const code = e.code || 'error';
          return send(res, e.status || statusFor(code), {
            ok: false,
            id: `http_${t0}`,
            error: { code, message: e.message || String(e) },
            ms: Date.now() - t0,
          });
        }
      }
    } catch (e) {
      const code = e.code || 'error';
      return send(res, e.status || statusFor(code), {
        ok: false,
        error: { code, message: e.message || String(e) },
      });
    }

    send(res, 404, { ok: false, error: { code: 'not_found', message: 'Route inconnue' } });
  };
}
