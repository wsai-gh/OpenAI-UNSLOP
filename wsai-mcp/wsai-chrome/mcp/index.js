#!/usr/bin/env node
/**
 * MCP server (stdio) — wrappe l'API HTTP locale WSAI.
 * Starts the local bridge when needed; browser control requires a paired extension.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadOrCreateToken, PORT } from '../server/src/config.js';
import { ensureBridge } from './bridge.js';
import fs from 'node:fs';
const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const token = loadOrCreateToken();

const HOST = '127.0.0.1';

async function callTool(tool, tabId, args = {}, timeoutMs) {
  await ensureBridge(token);
  let effective = timeoutMs;
  if (effective == null && tool === 'wait') {
    const ms = Number(args.ms) || 0;
    const waitTo = Number(args.timeoutMs) || 0;
    effective = Math.max(30_000, ms + 3000, waitTo + 3000);
  }
  if (effective == null && tool === 'wait_navigation') {
    effective = Math.max(30_000, (Number(args.timeoutMs) || 15000) + 3000);
  }
  if (effective == null && tool === 'upload_file') {
    effective = 60_000;
  }
  const body = { tool, tabId, args: { ...args, clientId: process.env.WSAI_CLIENT_ID || args.clientId }, timeoutMs: effective };
  const res = await fetch(`http://${HOST}:${PORT}/v1/tools/${encodeURIComponent(tool)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(125_000),
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`${json.error?.code || 'error'}: ${json.error?.message || res.statusText}`);
  }
  return json;
}

async function api(path, { method = 'GET', body } = {}) {
  await ensureBridge(token);
  const res = await fetch(`http://${HOST}:${PORT}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(125_000),
    body: body != null ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`${json.error?.code || 'error'}: ${json.error?.message || res.statusText}`);
  }
  return json;
}

function textResult(data) {
  if (data?.data?.base64 && String(data.data.mime || '').startsWith('image/')) {
    const { base64, ...metadata } = data.data;
    return { content: [
      { type: 'text', text: JSON.stringify({ ...data, data: metadata }, null, 2) },
      { type: 'image', data: base64, mimeType: metadata.mime },
    ] };
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

const server = new McpServer({
  name: 'wsai-chrome',
  version,
});

server.tool('list_tabs', 'Liste tous les onglets Chrome', {}, async () => {
  return textResult(await callTool('list_tabs', null, {}));
});

server.tool(
  'resolve_tab',
  'Retrouve un onglet par URL/titre (survit au churn de tabId). Prefere la fenetre focalisee.',
  {
    urlIncludes: z.string().optional(),
    titleIncludes: z.string().optional(),
    injectableOnly: z.boolean().optional(),
    windowId: z.number().optional(),
    activeWindowOnly: z.boolean().optional(),
  },
  async (args) => textResult(await callTool('resolve_tab', null, args)),
);

server.tool(
  'activate_tab',
  'Active un onglet',
  { tabId: z.number() },
  async ({ tabId }) => textResult(await callTool('activate_tab', tabId, {})),
);

server.tool(
  'navigate',
  'Navigue un onglet vers une URL',
  { tabId: z.number(), url: z.string() },
  async ({ tabId, url }) => textResult(await callTool('navigate', tabId, { url })),
);

server.tool(
  'back',
  'Page precedente',
  { tabId: z.number() },
  async ({ tabId }) => textResult(await callTool('back', tabId, {})),
);

server.tool(
  'get_url',
  'URL et titre courants',
  { tabId: z.number() },
  async ({ tabId }) => textResult(await callTool('get_url', tabId, {})),
);

server.tool(
  'get_text',
  'Texte visible de la page (sans eval)',
  {
    tabId: z.number(),
    maxLen: z.number().optional(),
    selector: z.string().optional(),
  },
  async ({ tabId, maxLen, selector }) =>
    textResult(await callTool('get_text', tabId, { maxLen, selector })),
);

server.tool(
  'find',
  'Cherche elements interactifs par texte ou role (puis click avec la ref)',
  {
    tabId: z.number(),
    query: z.string().optional(),
    role: z.string().optional(),
    limit: z.number().optional(),
    viewportOnly: z.boolean().optional(),
  },
  async ({ tabId, query, role, limit, viewportOnly }) =>
    textResult(await callTool('find', tabId, { query, role, limit, viewportOnly })),
);

server.tool(
  'snapshot',
  'Arbre interactif avec refs (e1, e2…) pour click/type. Inclut dialogs/menus ouverts.',
  {
    tabId: z.number(),
    interactive: z.boolean().optional(),
    viewportOnly: z.boolean().optional(),
  },
  async ({ tabId, interactive, viewportOnly }) =>
    textResult(
      await callTool('snapshot', tabId, {
        interactive: interactive !== false,
        viewportOnly,
      }),
    ),
);

server.tool(
  'observe',
  'Digest structuré de la page (URL, titre, contrôles actionnables, extrait de texte, problèmes détectés). Un seul appel pour ancrer un agent sans halluciner.',
  { tabId: z.number() },
  async ({ tabId }) => textResult(await callTool('observe', tabId, {})),
);

server.tool(
  'click',
  'Clique un element par ref de snapshot, ou par query/role (find + click)',
  {
    tabId: z.number(),
    ref: z.string().optional(),
    query: z.string().optional(),
    role: z.string().optional(),
    index: z.number().optional(),
  },
  async ({ tabId, ref, query, role, index }) =>
    textResult(await callTool('click', tabId, { ref, query, role, index })),
);

server.tool(
  'type',
  'Tape du texte dans un champ (ref). contenteditable: insertText/InputEvent (React/Lexical OK). submit: form, bouton Send, ou Enter.',
  {
    tabId: z.number(),
    ref: z.string(),
    text: z.string(),
    submit: z.boolean().optional(),
    clear: z.boolean().optional(),
  },
  async (args) => {
    const { tabId, ...rest } = args;
    return textResult(await callTool('type', tabId, rest));
  },
);

server.tool(
  'press',
  'Envoie une touche',
  { tabId: z.number(), key: z.string(), ref: z.string().optional() },
  async ({ tabId, key, ref }) => textResult(await callTool('press', tabId, { key, ref })),
);

server.tool(
  'screenshot',
  'Capture onglet (jpeg par defaut). Saves in the user data directory and returns the path.',
  {
    tabId: z.number(),
    format: z.enum(['png', 'jpeg']).optional(),
    quality: z.number().optional(),
    maxWidth: z.number().optional(),
    path: z.string().optional(),
    save: z.boolean().optional(),
    includeBase64: z.boolean().optional(),
  },
  async ({ tabId, format, quality, maxWidth, path: shotPath, save, includeBase64 }) =>
    textResult(
      await callTool('screenshot', tabId, {
        format,
        quality,
        maxWidth,
        path: shotPath,
        // MCP defaults to saving file (avoids flooding agent context)
        save: save !== false,
        includeBase64: includeBase64 !== false,
      }),
    ),
);

server.tool(
  'eval',
  'Execute du JS. Defaut world ISOLATED (CSP-safe, DOM OK). world MAIN seulement si la page autorise unsafe-eval.',
  {
    tabId: z.number(),
    js: z.string(),
    world: z.enum(['ISOLATED', 'MAIN']).optional(),
  },
  async ({ tabId, js, world }) => textResult(await callTool('eval', tabId, { js, world })),
);

server.tool(
  'wait',
  'Attends ms, selector, url, et/ou load. Le timeout hub suit ms/timeoutMs (plus de coupe a 10s).',
  {
    tabId: z.number(),
    ms: z.number().optional(),
    selector: z.string().optional(),
    url: z.string().optional(),
    load: z.boolean().optional(),
    timeoutMs: z.number().optional(),
  },
  async ({ tabId, ...args }) => textResult(await callTool('wait', tabId, args)),
);

server.tool(
  'upload_file',
  'Injecte un fichier dans input[type=file] (dropzones Teamtailor etc.). path local (lu par le serveur) ou base64.',
  {
    tabId: z.number(),
    ref: z.string().optional(),
    selector: z.string().optional(),
    path: z.string().optional(),
    base64: z.string().optional(),
    name: z.string().optional(),
    mimeType: z.string().optional(),
  },
  async ({ tabId, ...args }) => textResult(await callTool('upload_file', tabId, args)),
);

server.tool(
  'wait_navigation',
  'Attends changement d URL (ou match) + load complete',
  {
    tabId: z.number(),
    url: z.string().optional(),
    timeoutMs: z.number().optional(),
    settleMs: z.number().optional(),
  },
  async ({ tabId, ...args }) => textResult(await callTool('wait_navigation', tabId, args)),
);

server.tool(
  'scroll',
  'Scroll page ou vers un ref',
  {
    tabId: z.number(),
    ref: z.string().optional(),
    dy: z.number().optional(),
    dx: z.number().optional(),
    to: z.enum(['top', 'bottom']).optional(),
  },
  async ({ tabId, ...args }) => textResult(await callTool('scroll', tabId, args)),
);

server.tool(
  'new_tab',
  'Ouvre un nouvel onglet',
  { url: z.string().optional(), active: z.boolean().optional() },
  async (args) => textResult(await callTool('new_tab', null, args)),
);

server.tool(
  'close_tab',
  'Ferme un onglet',
  { tabId: z.number() },
  async ({ tabId }) => textResult(await callTool('close_tab', tabId, {})),
);

server.tool(
  'parallel_navigate',
  'Ouvre plusieurs onglets en parallèle et navigue (recherches / sites simultanés)',
  {
    urls: z.array(z.string()).min(1).max(8),
    active: z.boolean().optional(),
  },
  async ({ urls, active }) => {
    const results = await Promise.all(
      urls.map(async (url) => {
        const created = await callTool('new_tab', null, { url, active: active === true });
        return { url, tabId: created.data?.id, data: created.data };
      }),
    );
    return textResult({ tabs: results });
  },
);

server.tool('console_settings', 'Lit le mode cerveau Local/Cloud et l’état des clés (sans secrets)', {}, async () =>
  textResult(await api('/api/settings')),
);

server.tool(
  'console_session',
  'Lit une session console (messages, brief, run) ou en crée une',
  { sessionId: z.string().optional(), create: z.boolean().optional() },
  async ({ sessionId, create }) => {
    if (create || !sessionId) return textResult(await api('/api/sessions', { method: 'POST' }));
    return textResult(await api(`/api/sessions/${encodeURIComponent(sessionId)}`));
  },
);

server.tool(
  'console_chat',
  'Envoie un message à la console (rédige / met à jour le cahier des charges)',
  { sessionId: z.string(), message: z.string() },
  async ({ sessionId, message }) =>
    textResult(
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/chat`, {
        method: 'POST',
        body: { message },
      }),
    ),
);

server.tool(
  'console_go',
  'Lance le brief de la session (workers multi-onglets). Nécessite une clé API (pas mode Cursor).',
  { sessionId: z.string() },
  async ({ sessionId }) =>
    textResult(
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/go`, { method: 'POST', body: {} }),
    ),
);

const transport = new StdioServerTransport();
await ensureBridge(token);
await server.connect(transport);
