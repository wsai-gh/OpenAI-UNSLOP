import { chatCompletion } from './providers.js';
import { getActiveCredentials } from './settings.js';
import {
  BRIEF_SYSTEM,
  WORKER_SYSTEM,
  normalizeBrief,
  briefToMarkdown,
  emptySession,
  newSessionId,
} from './brief.js';
import { dispatch } from '../tools.js';

const sessions = new Map();
const MAX_SESSIONS = 20;

function getSession(id) {
  if (id && sessions.has(id)) return sessions.get(id);
  return null;
}

function putSession(session) {
  session.updatedAt = Date.now();
  sessions.set(session.id, session);
  while (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0];
    if (oldest) sessions.delete(oldest.id);
    else break;
  }
  return session;
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    /* continue */
  }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      /* continue */
    }
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

async function llm({ messages, jsonMode = true }) {
  const cred = getActiveCredentials();
  if (cred.mode === 'cursor') {
    const err = new Error(
      'Mode Local → Cursor : utilise Cursor/MCP pour piloter, ou passe en clé API.',
    );
    err.code = 'cursor_mode';
    throw err;
  }
  return chatCompletion({
    providerId: cred.providerId,
    apiKey: cred.apiKey,
    baseUrlOverride: cred.baseUrlOverride,
    model: cred.model,
    messages,
    jsonMode,
  });
}

export function createSession(seed) {
  const session = emptySession();
  if (seed?.messages) session.messages = seed.messages;
  return putSession(session);
}

export function ensureSession(sessionId) {
  let s = getSession(sessionId);
  if (!s) {
    s = emptySession();
    if (sessionId) s.id = sessionId;
    putSession(s);
  }
  return s;
}

export function getSessionPublic(sessionId) {
  const s = ensureSession(sessionId);
  return {
    id: s.id,
    messages: s.messages,
    brief: s.brief,
    briefMarkdown: briefToMarkdown(s.brief),
    run: s.run
      ? {
          ...s.run,
          workers: (s.run.workers || []).map((w) => ({
            ...w,
            // trim heavy logs in list
            log: (w.log || []).slice(-12),
          })),
        }
      : null,
    updatedAt: s.updatedAt,
  };
}

export async function chat(sessionId, userText) {
  const s = ensureSession(sessionId);
  const text = String(userText || '').trim();
  if (!text) throw Object.assign(new Error('Message vide'), { code: 'invalid_args' });

  s.messages.push({ role: 'user', content: text, at: Date.now() });

  const history = s.messages.slice(-16).map((m) => ({ role: m.role, content: m.content }));
  const { text: out } = await llm({
    messages: [{ role: 'system', content: BRIEF_SYSTEM }, ...history],
    jsonMode: true,
  });

  const parsed = extractJson(out) || { reply: out, brief: null };
  const reply = String(parsed.reply || out || 'OK').slice(0, 4000);
  s.messages.push({ role: 'assistant', content: reply, at: Date.now() });

  if (parsed.brief && (parsed.brief.tasks?.length || parsed.brief.goal)) {
    s.brief = normalizeBrief(parsed.brief);
  }

  putSession(s);
  return getSessionPublic(s.id);
}

export async function setBrief(sessionId, briefRaw) {
  const s = ensureSession(sessionId);
  s.brief = normalizeBrief(briefRaw);
  putSession(s);
  return getSessionPublic(s.id);
}

function pushLog(worker, entry) {
  worker.log = worker.log || [];
  worker.log.push({ at: Date.now(), ...entry });
  if (worker.log.length > 40) worker.log = worker.log.slice(-40);
}

async function snapshotDigest(hub, tabId) {
  try {
    const snap = await dispatch(hub, 'snapshot', tabId, { interactive: true }, 20000);
    const url = await dispatch(hub, 'get_url', tabId, {}, 8000).catch(() => ({}));
    const nodes = snap?.tree || snap?.nodes || snap?.elements || [];
    const compact =
      typeof snap === 'string'
        ? snap.slice(0, 6000)
        : JSON.stringify(nodes.length ? nodes : snap).slice(0, 6000);
    return {
      url: url?.url || '',
      title: url?.title || '',
      snapshot: compact,
    };
  } catch (e) {
    return { url: '', title: '', snapshot: `snapshot_error: ${e.message}` };
  }
}

async function runWorker(hub, task, onUpdate) {
  const worker = {
    taskId: task.id,
    title: task.title,
    tabId: null,
    status: 'running',
    success: false,
    summary: '',
    log: [],
  };
  onUpdate?.(worker);

  try {
    const created = await dispatch(
      hub,
      'new_tab',
      null,
      { url: task.startUrl || 'about:blank', active: false },
      15000,
    );
    worker.tabId = created.id;
    pushLog(worker, { kind: 'tab', message: `onglet ${worker.tabId}` });
    onUpdate?.(worker);

    if (task.startUrl) {
      await dispatch(hub, 'wait', worker.tabId, { load: true, timeoutMs: 15000 }, 20000).catch(
        () => {},
      );
    }

    for (let step = 0; step < task.maxSteps; step++) {
      const view = await snapshotDigest(hub, worker.tabId);
      const { text: out } = await llm({
        messages: [
          { role: 'system', content: WORKER_SYSTEM },
          {
            role: 'user',
            content: JSON.stringify({
              task: {
                title: task.title,
                instructions: task.instructions,
                startUrl: task.startUrl,
              },
              step: step + 1,
              maxSteps: task.maxSteps,
              page: { url: view.url, title: view.title },
              snapshot: view.snapshot,
            }),
          },
        ],
        jsonMode: true,
      });

      const decision = extractJson(out) || { done: true, success: false, summary: out };
      pushLog(worker, {
        kind: 'think',
        message: decision.thought || decision.summary || `step ${step + 1}`,
      });

      if (decision.done) {
        worker.status = 'done';
        worker.success = !!decision.success;
        worker.summary = String(decision.summary || '').slice(0, 1000);
        onUpdate?.(worker);
        break;
      }

      const action = decision.action || {};
      const tool = action.tool;
      const args = { ...(action.args || {}) };
      // Allow tabId override only for this worker
      if (!tool) {
        pushLog(worker, { kind: 'error', message: 'action.tool manquant' });
        continue;
      }

      try {
        const data = await dispatch(hub, tool, worker.tabId, args, 30000);
        pushLog(worker, {
          kind: 'tool',
          message: `${tool} ok`,
          tool,
        });
        if (tool === 'navigate') {
          await dispatch(hub, 'wait', worker.tabId, { load: true, timeoutMs: 12000 }, 15000).catch(
            () => {},
          );
        }
        onUpdate?.(worker);
        void data;
      } catch (e) {
        pushLog(worker, { kind: 'error', message: `${tool}: ${e.message}` });
        onUpdate?.(worker);
      }
    }

    if (worker.status === 'running') {
      worker.status = 'done';
      worker.success = false;
      worker.summary = worker.summary || 'Budget de steps épuisé';
    }
  } catch (e) {
    worker.status = 'failed';
    worker.success = false;
    worker.summary = e.message || String(e);
    pushLog(worker, { kind: 'error', message: worker.summary });
  }

  onUpdate?.(worker);
  return worker;
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function go(hub, sessionId) {
  const s = ensureSession(sessionId);
  if (!s.brief || !s.brief.tasks?.length) {
    throw Object.assign(new Error('Pas de cahier des charges. Parle d’abord à l’IA.'), {
      code: 'no_brief',
    });
  }

  const cred = getActiveCredentials();
  if (cred.mode === 'cursor') {
    throw Object.assign(
      new Error('Mode Cursor: lance l’exécution depuis Cursor (MCP), ou choisis une clé API.'),
      { code: 'cursor_mode' },
    );
  }

  const brief = s.brief;
  const maxRounds = brief.loop?.enabled ? brief.loop.maxRounds : 1;
  const concurrency = brief.parallel ? brief.maxWorkers : 1;

  s.run = {
    id: newSessionId(),
    status: 'running',
    round: 0,
    maxRounds,
    workers: [],
    startedAt: Date.now(),
    finishedAt: null,
    summary: '',
  };
  putSession(s);

  const allWorkers = [];

  for (let round = 1; round <= maxRounds; round++) {
    s.run.round = round;
    putSession(s);

    const workers = await mapPool(brief.tasks, concurrency, async (task) => {
      const w = await runWorker(hub, task, (live) => {
        const others = allWorkers.filter((x) => x.taskId !== live.taskId || x.round !== round);
        // keep previous rounds + update current
        const current = { ...live, round };
        const idx = s.run.workers.findIndex((x) => x.taskId === live.taskId && x.round === round);
        if (idx >= 0) s.run.workers[idx] = current;
        else s.run.workers.push(current);
        putSession(s);
        void others;
      });
      return { ...w, round };
    });

    allWorkers.push(...workers);
    s.run.workers = [...allWorkers];
    putSession(s);

    if (!brief.loop?.enabled) break;

    // Ask LLM if we should continue looping
    const digest = workers
      .map((w) => `- ${w.title}: ${w.success ? 'OK' : 'KO'} — ${w.summary}`)
      .join('\n');
    const { text: loopOut } = await llm({
      messages: [
        {
          role: 'system',
          content:
            'Décide si on continue la boucle. JSON: { "continue": false, "reason": "..." }',
        },
        {
          role: 'user',
          content: JSON.stringify({
            until: brief.loop.until,
            round,
            maxRounds,
            results: digest,
          }),
        },
      ],
      jsonMode: true,
    });
    const loopDecision = extractJson(loopOut) || { continue: false };
    if (!loopDecision.continue) {
      s.run.summary = loopDecision.reason || 'Boucle arrêtée';
      break;
    }
  }

  const ok = allWorkers.filter((w) => w.success).length;
  s.run.status = 'done';
  s.run.finishedAt = Date.now();
  s.run.summary =
    s.run.summary || `${ok}/${allWorkers.length} tâches OK sur ${s.run.round} tour(s)`;
  brief.status = 'done';
  putSession(s);
  return getSessionPublic(s.id);
}

export function listSessions() {
  return [...sessions.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 10)
    .map((s) => ({
      id: s.id,
      title: s.brief?.title || s.messages[0]?.content?.slice(0, 60) || 'Session',
      hasBrief: !!s.brief,
      runStatus: s.run?.status || null,
      updatedAt: s.updatedAt,
    }));
}
