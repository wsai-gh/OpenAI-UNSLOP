import { sendToTab, ensureContentScript, isInjectable } from './inject.js';

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

async function getTab(tabId) {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    fail('tab_not_found', `Onglet ${tabId} introuvable`);
  }
}

function truthy(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

async function waitUrlMatch(tabId, pattern, deadline) {
  while (Date.now() < deadline) {
    const tab = await getTab(tabId);
    const cur = tab.url || '';
    let ok = false;
    try {
      ok = new RegExp(pattern).test(cur) || cur.includes(pattern);
    } catch {
      ok = cur.includes(pattern);
    }
    if (ok) return { matched: true, url: cur };
    await new Promise((r) => setTimeout(r, 100));
  }
  fail('timeout', `URL non match: ${pattern}`);
}

async function waitLoadComplete(tabId, deadline) {
  while (Date.now() < deadline) {
    const tab = await getTab(tabId);
    if (tab.status === 'complete') return { matched: true, url: tab.url || '', status: 'complete' };
    await new Promise((r) => setTimeout(r, 100));
  }
  fail('timeout', 'Navigation load incomplete');
}

async function dataUrlToResized(dataUrl, { format, quality, maxWidth }) {
  if (!maxWidth || !(Number(maxWidth) > 0)) return dataUrl;
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);
  try {
    const mw = Math.floor(Number(maxWidth));
    if (bmp.width <= mw) return dataUrl;
    const h = Math.max(1, Math.round((bmp.height * mw) / bmp.width));
    const canvas = new OffscreenCanvas(mw, h);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, mw, h);
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const q = format === 'png' ? undefined : Math.min(1, Math.max(0.1, (Number(quality) || 70) / 100));
    const out = await canvas.convertToBlob({ type: mime, quality: q });
    const buf = await out.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return `data:${mime};base64,${btoa(binary)}`;
  } finally {
    bmp.close?.();
  }
}

export async function route(method, tabId, params = {}) {
  switch (method) {
    case 'list_tabs': {
      const tabs = await chrome.tabs.query({});
      let focusedWindowId = null;
      try {
        const wins = await chrome.windows.getAll();
        focusedWindowId = wins.find((w) => w.focused)?.id ?? null;
      } catch {
        /* ignore */
      }
      const mapped = tabs.map((t) => ({
        id: t.id,
        windowId: t.windowId,
        title: t.title || '',
        url: t.url || '',
        active: !!t.active,
        focusedWindow: focusedWindowId != null && t.windowId === focusedWindowId,
        status: t.status || '',
        injectable: isInjectable(t.url || ''),
      }));
      mapped.sort((a, b) => {
        if (a.focusedWindow !== b.focusedWindow) return a.focusedWindow ? -1 : 1;
        if (a.active !== b.active) return a.active ? -1 : 1;
        return (a.id || 0) - (b.id || 0);
      });
      return { tabs: mapped, focusedWindowId };
    }

    case 'new_tab': {
      const url = params.url || 'about:blank';
      const tab = await chrome.tabs.create({ url, active: params.active !== false });
      return { id: tab.id, windowId: tab.windowId, url: tab.pendingUrl || url };
    }

    case 'close_tab': {
      await getTab(tabId);
      await chrome.tabs.remove(tabId);
      return { closed: true, id: tabId };
    }

    case 'activate_tab': {
      const tab = await getTab(tabId);
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tabId, { active: true });
      return { id: tabId, windowId: tab.windowId };
    }

    case 'navigate': {
      if (!params.url) fail('invalid_args', 'url requis');
      await getTab(tabId);
      try {
        const updated = await chrome.tabs.update(tabId, { url: params.url });
        return { url: updated.pendingUrl || params.url };
      } catch (e) {
        fail('navigate_failed', e.message || 'navigate failed');
      }
      break;
    }

    case 'back': {
      await getTab(tabId);
      await chrome.tabs.goBack(tabId).catch(() => {});
      const tab = await getTab(tabId);
      return { url: tab.url || '' };
    }

    case 'get_url': {
      const tab = await getTab(tabId);
      return { url: tab.url || '', title: tab.title || '' };
    }

    case 'screenshot': {
      const tab = await getTab(tabId);
      const prev = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      const prevId = prev[0]?.id;
      if (!tab.active) {
        await chrome.tabs.update(tabId, { active: true });
        await new Promise((r) => setTimeout(r, 80));
      }
      // jpeg by default — smaller agent payloads
      const format = params.format === 'png' ? 'png' : 'jpeg';
      const quality = Number(params.quality) > 0 ? Number(params.quality) : 70;
      let dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format,
        quality: format === 'jpeg' ? quality : undefined,
      });
      if (prevId && prevId !== tabId) {
        await chrome.tabs.update(prevId, { active: true }).catch(() => {});
      }
      if (params.maxWidth != null) {
        dataUrl = await dataUrlToResized(dataUrl, {
          format,
          quality,
          maxWidth: params.maxWidth,
        });
      }
      const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      return {
        base64,
        mime,
        bytes: Math.floor((base64.length * 3) / 4),
        format,
      };
    }

    case 'eval': {
      if (typeof params.js !== 'string') fail('invalid_args', 'js requis');
      await getTab(tabId);
      await ensureContentScript(tabId).catch(() => {});
      // ISOLATED by default: page CSP (e.g. ChatGPT) blocks new Function in MAIN.
      const world = params.world === 'MAIN' ? 'MAIN' : 'ISOLATED';
      const runEval = async (w) => {
        const results = await chrome.scripting.executeScript({
          target: { tabId },
          world: w,
          func: async (code) => {
            // eslint-disable-next-line no-new-func
            const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
            try {
              const trimmed = String(code).trim();
              const body =
                /\breturn\b/.test(trimmed) || trimmed.includes('\n')
                  ? trimmed
                  : `return (${trimmed});`;
              const fn = new AsyncFunction(body);
              const result = await fn();
              return { ok: true, result };
            } catch (e) {
              const msg = String(e && e.message ? e.message : e);
              const trustedTypesBlocked = /trusted type/i.test(msg);
              const cspBlocked = /unsafe-eval|content security policy|EvalError/i.test(msg);
              return {
                ok: false,
                error: msg,
                trustedTypesBlocked,
                cspBlocked,
              };
            }
          },
          args: [params.js],
        });
        return results?.[0]?.result;
      };

      let out;
      try {
        out = await runEval(world);
      } catch (e) {
        const msg = String(e?.message || e);
        fail('eval_error', msg);
      }
      if (!out) fail('eval_error', 'Pas de resultat');
      if (!out.ok && out.cspBlocked && world === 'MAIN') {
        // Automatic fallback for CSP-locked pages
        try {
          out = await runEval('ISOLATED');
          if (out?.ok) {
            return {
              result: out.result ?? null,
              world: 'ISOLATED',
              note: 'MAIN blocked by page CSP; ran in ISOLATED (DOM ok, page JS vars not shared)',
            };
          }
        } catch {
          /* fall through */
        }
      }
      if (!out.ok) {
        const err = new Error(
          out.cspBlocked
            ? `${out.error} — utilise world ISOLATED (defaut) ou evite eval sur cette page`
            : out.error || 'eval failed',
        );
        err.code = out.trustedTypesBlocked
          ? 'trusted_types_blocked'
          : out.cspBlocked
            ? 'csp_blocked'
            : 'eval_error';
        throw err;
      }
      return { result: out.result ?? null, world };
    }

    case 'wait': {
      const hasMs = params.ms != null && params.ms !== '';
      const hasUrl = params.url != null && params.url !== '';
      const hasSelector = params.selector != null && params.selector !== '';
      const hasLoad = truthy(params.load);
      if (!hasMs && !hasUrl && !hasSelector && !hasLoad) {
        fail('invalid_args', 'Attends au moins un de: selector, url, ms, load');
      }

      // Honor ms when it exceeds timeoutMs (agents often pass only ms:25000)
      const requestedMs = hasMs ? Number(params.ms) || 0 : 0;
      const timeoutMs = Math.max(Number(params.timeoutMs) || 0, requestedMs, 10000);
      const out = {};

      if (hasMs && !hasUrl && !hasSelector && !hasLoad) {
        await new Promise((r) => setTimeout(r, requestedMs));
        return { matched: true, ms: requestedMs };
      }

      // Optional initial delay when combined with other conditions
      if (hasMs) {
        await new Promise((r) => setTimeout(r, requestedMs));
        out.ms = requestedMs;
      }

      const deadline = Date.now() + timeoutMs;

      if (hasLoad) {
        Object.assign(out, await waitLoadComplete(tabId, deadline));
      }
      if (hasUrl) {
        Object.assign(out, await waitUrlMatch(tabId, String(params.url), deadline));
      }
      if (hasSelector) {
        const sel = await sendToTab(tabId, {
          type: 'wsai_wait',
          params: { selector: params.selector, timeoutMs: Math.max(0, deadline - Date.now()) },
        });
        Object.assign(out, sel);
      }
      out.matched = true;
      return out;
    }

    case 'wait_navigation': {
      const tab0 = await getTab(tabId);
      const fromUrl = tab0.url || '';
      const timeoutMs = Number(params.timeoutMs) || 15000;
      const deadline = Date.now() + timeoutMs;
      const urlPattern = params.url != null && params.url !== '' ? String(params.url) : null;
      const settleMs = Number(params.settleMs) || 0;

      // Wait until URL changes or matches pattern, then load complete
      let changed = false;
      while (Date.now() < deadline) {
        const tab = await getTab(tabId);
        const cur = tab.url || '';
        if (urlPattern) {
          let ok = false;
          try {
            ok = new RegExp(urlPattern).test(cur) || cur.includes(urlPattern);
          } catch {
            ok = cur.includes(urlPattern);
          }
          if (ok) {
            changed = true;
            break;
          }
        } else if (cur !== fromUrl) {
          changed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!changed && !urlPattern) {
        // Same URL still loading (e.g. soft reload) — require load complete
      } else if (!changed && urlPattern) {
        fail('timeout', `URL non match: ${urlPattern}`);
      }

      const load = await waitLoadComplete(tabId, deadline);
      if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
      const tab = await getTab(tabId);
      return {
        matched: true,
        fromUrl,
        url: tab.url || load.url || '',
        status: tab.status || 'complete',
      };
    }

    case 'snapshot':
    case 'get_text':
    case 'find':
    case 'audit':
    case 'click':
    case 'type':
    case 'press':
    case 'scroll':
    case 'upload_file':
      return sendToTab(tabId, { type: `wsai_${method}`, params });

    default:
      fail('unknown_tool', `Methode inconnue: ${method}`);
  }
}
