import { WebSocketServer } from 'ws';
import { once } from 'node:events';
import { isLocalRequest, checkSocketToken } from './auth.js';
import { DEFAULT_TIMEOUT_MS } from './config.js';

let seq = 0;

export class WsHub {
  constructor({ serverVersion, tools } = {}) {
    /** @type {Map<string, { id: string, ws: import('ws').WebSocket, extensionId: string|null, extensionVersion: string|null, instanceId: string|null, connectedAt: number, label: string }>} */
    this.clients = new Map();
    /** tabId -> clientId */
    this.tabOwner = new Map();
    this.pending = new Map();
    this.tabQueues = new Map();
    this.startedAt = Date.now();
    this.serverVersion = serverVersion || null;
    this.tools = tools || null;
    this.pingTimer = null;
    this.roundRobin = 0;
  }

  attach(server) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 20 * 1024 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname !== '/ext') {
        socket.destroy();
        return;
      }
      if (!isLocalRequest(req) || !checkSocketToken(url)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.bindExtension(ws);
      });
    });

    if (!this.pingTimer) {
      this.pingTimer = setInterval(() => {
        for (const client of this.clients.values()) {
          if (client.ws.readyState === 1) {
            try {
              client.ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
            } catch {
              /* ignore */
            }
          }
        }
      }, 15_000);
    }
  }

  bindExtension(ws) {
    const id = `ext_${Date.now().toString(36)}_${(++seq).toString(36)}`;
    const client = {
      id,
      ws,
      extensionId: null,
      extensionVersion: null,
      instanceId: null,
      connectedAt: Date.now(),
      label: id,
    };
    this.clients.set(id, client);
    console.log(
      JSON.stringify({
        ts: Date.now(),
        level: 'info',
        msg: 'extension_connected',
        clientId: id,
        clients: this.clients.size,
      }),
    );

    ws.on('message', (raw) => this.onMessage(id, raw));
    ws.on('close', () => this.dropClient(id));
    ws.on('error', () => {});
  }

  dropClient(clientId) {
    const client = this.clients.get(clientId);
    if (!client) return;
    this.clients.delete(clientId);
    for (const [tabId, owner] of this.tabOwner) {
      if (owner === clientId) this.tabOwner.delete(tabId);
    }
    for (const [reqId, p] of this.pending) {
      if (p.clientId !== clientId) continue;
      clearTimeout(p.timer);
      this.pending.delete(reqId);
      p.reject(Object.assign(new Error('extension_disconnected'), { code: 'extension_disconnected' }));
    }
    console.log(
      JSON.stringify({
        ts: Date.now(),
        level: 'info',
        msg: 'extension_disconnected',
        clientId,
        clients: this.clients.size,
      }),
    );
  }

  onMessage(clientId, raw) {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    const client = this.clients.get(clientId);
    if (!client) return;

    if (msg.type === 'pong') return;
    if (msg.type === 'hello') {
      client.ready = true;
      this.wss?.emit('paired-extension');
      client.extensionVersion = msg.extensionVersion || msg.version || null;
      client.extensionId = msg.extensionId || null;
      client.instanceId = msg.instanceId || null;
      client.label = client.instanceId
        ? String(client.instanceId).slice(0, 8)
        : client.extensionId
          ? `${String(client.extensionId).slice(0, 8)}…`
          : clientId;
      // Remplace seulement la meme instance (SW restart), PAS un autre Chrome
      // avec le meme extensionId (unpacked path = meme id entre profils).
      if (client.instanceId) {
        for (const [otherId, other] of this.clients) {
          if (otherId === clientId) continue;
          if (other.instanceId && other.instanceId === client.instanceId) {
            try {
              other.ws.close();
            } catch {
              /* ignore */
            }
            this.dropClient(otherId);
          }
        }
      }
      return;
    }
    if (msg.type !== 'result' || !msg.id) return;
    const pending = this.pending.get(msg.id);
    if (!pending || pending.clientId !== clientId) return;
    this.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) pending.resolve(msg.data ?? {});
    else {
      const err = new Error(msg.error?.message || 'extension_error');
      err.code = msg.error?.code || 'extension_error';
      pending.reject(err);
    }
  }

  liveClients() {
    return [...this.clients.values()].filter((c) => c.ws.readyState === 1);
  }

  get extensionConnected() {
    return this.liveClients().length > 0;
  }

  health() {
    const lats = this.statsLatencies();
    const sorted = [...lats].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
    const last = lats[lats.length - 1];
    const clients = this.liveClients().map((c) => ({
      id: c.id,
      instanceId: c.instanceId || null,
      extensionId: c.extensionId,
      extensionVersion: c.extensionVersion,
      label: c.label,
      connectedAt: c.connectedAt,
    }));
    return {
      ok: true,
      extensionConnected: this.extensionConnected,
      extensions: clients.length,
      clients,
      extensionVersion: clients[0]?.extensionVersion || null,
      extensionId: clients[0]?.extensionId || null,
      serverVersion: this.serverVersion || null,
      tools: this.tools || null,
      uptimeMs: Date.now() - this.startedAt,
      requests_total: this._requests || 0,
      errors_total: this._errors || 0,
      p95_ms_simple: p95,
      last_ms: last ?? null,
      recent: (this._recent || []).slice(-40),
    };
  }

  statsLatencies() {
    return this._latencies || [];
  }

  recordEvent(entry) {
    if (!this._recent) this._recent = [];
    this._recent.push({ ...entry, at: entry.at || Date.now() });
    if (this._recent.length > 80) this._recent.shift();
  }

  pickClient(preferredId) {
    const live = this.liveClients();
    if (!live.length) return null;
    if (preferredId) {
      const matches = live.filter((c) => c.id === preferredId || c.instanceId === preferredId);
      if (matches.length === 1) return matches[0];
      throw Object.assign(new Error('Unknown clientId. Use list_tabs to select a browser.'), { code: 'invalid_args' });
    }
    if (live.length > 1) throw Object.assign(new Error('Multiple browsers connected. Set clientId or WSAI_CLIENT_ID.'), { code: 'invalid_args' });
    this.roundRobin = (this.roundRobin + 1) % live.length;
    return live[this.roundRobin];
  }

  rememberTabs(clientId, tabs) {
    for (const t of tabs || []) {
      if (t?.id != null) this.tabOwner.set(t.id, clientId);
    }
  }

  async resolveClientForTab(tabId) {
    const owned = this.tabOwner.get(tabId);
    if (owned && this.clients.get(owned)?.ws.readyState === 1) {
      return this.clients.get(owned);
    }
    // Discover: ask every client for list_tabs
    const live = this.liveClients();
    await Promise.all(
      live.map(async (c) => {
        try {
          const data = await this._callClient(c, 'list_tabs', null, {}, 8000);
          this.rememberTabs(c.id, data?.tabs || []);
        } catch {
          /* ignore */
        }
      }),
    );
    const again = this.tabOwner.get(tabId);
    if (again && this.clients.get(again)?.ws.readyState === 1) {
      return this.clients.get(again);
    }
    return null;
  }

  async call(method, tabId, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this._requests = (this._requests || 0) + 1;
    // Chrome retries its socket after up to 8 seconds. Only delay a read of the
    // tab inventory during startup. Never replay an operation after dispatch.
    if (method === 'list_tabs' && this.wss && !this.liveClients().some(client => client.ready)) {
      const remaining = Math.trunc(Math.min(timeoutMs, 9000 - (Date.now() - this.startedAt)));
      if (remaining > 0) {
        const start = Date.now();
        try {
          await once(this.wss, 'paired-extension', { signal: AbortSignal.timeout(remaining) });
        } catch (error) {
          if (error.name !== 'AbortError') throw error;
        }
        timeoutMs = Math.max(1, timeoutMs - (Date.now() - start));
      }
    }
    const live = this.liveClients();
    if (!live.length) {
      this._errors = (this._errors || 0) + 1;
      const err = new Error('Aucune extension connectee. Charge WSAI dans Chrome.');
      err.code = 'extension_disconnected';
      throw err;
    }

    // Fan-out list_tabs across all Chromes
    if (method === 'list_tabs') {
      const chunks = await Promise.all(
        live.map(async (c) => {
          try {
            const data = await this._callClient(c, 'list_tabs', null, params, timeoutMs);
            this.rememberTabs(c.id, data?.tabs || []);
            return {
              focusedWindowId: data?.focusedWindowId ?? null,
              tabs: (data?.tabs || []).map((t) => ({
                ...t,
                clientId: c.id,
                extensionId: c.extensionId,
              })),
            };
          } catch {
            return { focusedWindowId: null, tabs: [] };
          }
        }),
      );
      const tabs = chunks.flatMap((c) => c.tabs);
      const focusedWindowId =
        live.length === 1 ? chunks[0]?.focusedWindowId ?? null : null;
      return { tabs, focusedWindowId };
    }

    const preferred = params.clientId || null;
    let client;

    if (tabId != null) {
      if (preferred) client = this.pickClient(preferred);
      else if (live.length > 1) {
        const matches = await Promise.all(live.map(async (c) => {
          const data = await this._callClient(c, 'list_tabs', null, {}, 8000);
          return data?.tabs?.some((t) => t.id === tabId) ? c : null;
        }));
        const owners = matches.filter(Boolean);
        if (owners.length > 1) throw Object.assign(new Error('Ambiguous tabId across profiles. Supply clientId.'), { code: 'invalid_args' });
        client = owners[0];
      } else client = await this.resolveClientForTab(tabId);
      if (!client) {
        this._errors = (this._errors || 0) + 1;
        const err = new Error(`Onglet ${tabId} introuvable sur les Chrome connectes`);
        err.code = 'tab_not_found';
        throw err;
      }
    } else {
      client = this.pickClient(preferred);
    }

    const run = () => this._callClient(client, method, tabId, params, timeoutMs);

    if (tabId == null) {
      const data = await run();
      if (method === 'new_tab' && data?.id != null) {
        this.tabOwner.set(data.id, client.id);
      }
      return data;
    }

    const queueKey = `${client.id}:${tabId}`;
    const prev = this.tabQueues.get(queueKey) || Promise.resolve();
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const next = prev.then(() => gate);
    this.tabQueues.set(queueKey, next);
    try {
      await prev;
      return await run();
    } finally {
      release();
      if (this.tabQueues.get(queueKey) === next) this.tabQueues.delete(queueKey);
    }
  }

  _callClient(client, method, tabId, params, timeoutMs) {
    const id = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const t0 = Date.now();
    return new Promise((resolve, reject) => {
      if (!client || client.ws.readyState !== 1) {
        const err = new Error('extension_disconnected');
        err.code = 'extension_disconnected';
        reject(err);
        return;
      }

      const timer = setTimeout(() => {
        this.pending.delete(id);
        this._errors = (this._errors || 0) + 1;
        const err = new Error(`Timeout apres ${timeoutMs}ms`);
        err.code = 'timeout';
        reject(err);
      }, timeoutMs);

      this.pending.set(id, {
        clientId: client.id,
        timer,
        resolve: (data) => {
          if (!this._latencies) this._latencies = [];
          const ms = Date.now() - t0;
          this._latencies.push(ms);
          if (this._latencies.length > 200) this._latencies.shift();
          this.recordEvent({ id, method, tabId, ok: true, ms, clientId: client.id });
          resolve(data);
        },
        reject: (err) => {
          this._errors = (this._errors || 0) + 1;
          this.recordEvent({
            id,
            method,
            tabId,
            ok: false,
            ms: Date.now() - t0,
            error: err.code || 'error',
            clientId: client.id,
          });
          reject(err);
        },
      });

      try {
        client.ws.send(
          JSON.stringify({
            type: 'call',
            id,
            method,
            tabId,
            params,
          }),
        );
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
}
