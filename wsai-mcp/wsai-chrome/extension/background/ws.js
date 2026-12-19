import { pushActivity, maybeRefreshPreview } from './debug-state.js';

const DEFAULT_PORT = 17373;
const WS_PATH = '/ext';

export class ExtSocket {
  constructor({ onCall }) {
    this.onCall = onCall;
    this.ws = null;
    this.gen = 0;
    this.backoff = 500;
    this.closed = true;
    this.reconnectTimer = null;
  }

  async start() {
    this.closed = false;
    await this.connect();
  }

  stop() {
    this.closed = true;
    this.clearReconnect();
    this.dropSocket(/* reconnect */ false);
    chrome.storage.local.set({ wsaiConnected: false }).catch(() => {});
  }

  clearReconnect() {
    if (this.reconnectTimer != null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  dropSocket(allowReconnectHandlers) {
    const ws = this.ws;
    this.ws = null;
    this.gen += 1;
    if (!ws) return;
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = allowReconnectHandlers ? ws.onclose : null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      /* ignore */
    }
  }

  async getPort() {
    const { wsaiPort } = await chrome.storage.local.get(['wsaiPort']);
    return Number(wsaiPort) || DEFAULT_PORT;
  }

  async getInstanceId() {
    const { wsaiInstanceId } = await chrome.storage.session.get(['wsaiInstanceId']).catch(() => ({}));
    if (wsaiInstanceId) return wsaiInstanceId;
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `i_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    try {
      await chrome.storage.session.set({ wsaiInstanceId: id });
    } catch {
      /* session storage may be unavailable — still use ephemeral id */
    }
    return id;
  }

  async connect() {
    if (this.closed) return;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.clearReconnect();
    const port = await this.getPort();
    const instanceId = await this.getInstanceId();
    const gen = ++this.gen;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.onclose = null;
        old.onerror = null;
        old.onopen = null;
        old.onmessage = null;
        old.close();
      } catch {
        /* ignore */
      }
    }

    const { wsaiToken } = await chrome.storage.local.get(['wsaiToken']);
    if (!wsaiToken) {
      await chrome.storage.local.set({ wsaiConnected: false, wsaiLastError: 'Pair this extension in Options using npm run token.' });
      return;
    }
    if (this.closed) return;
    const url = `ws://127.0.0.1:${port}${WS_PATH}?token=${encodeURIComponent(wsaiToken)}`;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      await chrome.storage.local.set({
        wsaiConnected: false,
        wsaiLastError: String(e),
      });
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      if (gen !== this.gen || this.ws !== ws) return;
      this.backoff = 500;
      try {
        ws.send(
          JSON.stringify({
            type: 'hello',
            version: 1,
            extensionVersion: chrome.runtime.getManifest().version,
            extensionId: chrome.runtime.id,
            instanceId,
          }),
        );
      } catch {
        /* ignore */
      }
      chrome.storage.local.set({ wsaiConnected: true, wsaiLastError: '' }).catch(() => {});
      console.log('[WSAI] Connecte au serveur (auto)');
    };

    ws.onmessage = async (ev) => {
      if (gen !== this.gen || this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'ping') {
        try {
          ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
        } catch {
          /* ignore */
        }
        return;
      }
      if (msg.type !== 'call') return;

      const t0 = Date.now();
      const params = msg.params || {};
      let result;
      let data;
      try {
        data = await this.onCall(msg.method, msg.tabId, params);
        result = { type: 'result', id: msg.id, ok: true, data };
      } catch (e) {
        result = {
          type: 'result',
          id: msg.id,
          ok: false,
          error: { code: e.code || 'extension_error', message: e.message || String(e) },
        };
      }
      const ms = Date.now() - t0;
      pushActivity({
        method: msg.method,
        tabId: msg.tabId,
        ok: !!result.ok,
        ms,
        params,
        error: result.ok ? '' : result.error?.message,
      }).catch(() => {});
      maybeRefreshPreview(msg.method, msg.tabId, data, !!result.ok).catch(() => {});
      if (gen === this.gen && this.ws === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(result));
        } catch {
          /* ignore */
        }
      }
    };

    ws.onerror = () => {
      if (gen !== this.gen || this.ws !== ws) return;
      chrome.storage.local
        .set({
          wsaiConnected: false,
          wsaiLastError: 'Serveur off — lance npm start (port ' + port + ')',
        })
        .catch(() => {});
    };

    ws.onclose = () => {
      if (gen !== this.gen) return;
      if (this.ws === ws) this.ws = null;
      chrome.storage.local.set({ wsaiConnected: false }).catch(() => {});
      if (!this.closed) this.scheduleReconnect();
    };
  }

  scheduleReconnect(delay) {
    if (this.closed) return;
    this.clearReconnect();
    const wait = delay != null ? delay : this.backoff;
    if (delay == null) this.backoff = Math.min(this.backoff * 2, 8000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, wait);
  }
}
