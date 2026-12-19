const ACTIVITY_MAX = 24;
const PREVIEW_WIDTH = 420;
const PREVIEW_QUALITY = 55;
const VISUAL_METHODS = new Set([
  'screenshot',
  'navigate',
  'click',
  'activate_tab',
  'back',
  'new_tab',
  'scroll',
]);

function summarizeParams(method, params = {}) {
  if (method === 'navigate' && params.url) return String(params.url).slice(0, 80);
  if (method === 'click' && (params.ref || params.selector || params.query)) {
    return String(params.ref || params.selector || params.query).slice(0, 60);
  }
  if (method === 'type' && params.text) return `"${String(params.text).slice(0, 40)}"`;
  if (method === 'find' && params.query) return String(params.query).slice(0, 60);
  if (method === 'wait' && params.selector) return String(params.selector).slice(0, 60);
  if (method === 'eval' && params.js) return String(params.js).replace(/\s+/g, ' ').slice(0, 50);
  return '';
}

async function shrinkDataUrl(dataUrl, maxWidth = PREVIEW_WIDTH, quality = PREVIEW_QUALITY) {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    try {
      const w = bmp.width;
      const h = bmp.height;
      const mw = Math.min(maxWidth, w);
      const nh = Math.max(1, Math.round((h * mw) / w));
      const canvas = new OffscreenCanvas(mw, nh);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, mw, nh);
      const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
      const buf = await out.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return `data:image/jpeg;base64,${btoa(binary)}`;
    } finally {
      bmp.close?.();
    }
  } catch {
    return dataUrl;
  }
}

export async function pushActivity({ method, tabId, ok, ms, params, error }) {
  const { wsaiActivity = [] } = await chrome.storage.local.get(['wsaiActivity']);
  const entry = {
    at: Date.now(),
    method: method || '',
    tabId: tabId ?? null,
    ok: !!ok,
    ms: ms ?? null,
    detail: summarizeParams(method, params),
    error: ok ? '' : String(error || '').slice(0, 120),
  };
  const next = [entry, ...(Array.isArray(wsaiActivity) ? wsaiActivity : [])].slice(0, ACTIVITY_MAX);
  await chrome.storage.local.set({
    wsaiActivity: next,
    wsaiLastTool: entry.method,
    wsaiLastToolAt: entry.at,
    wsaiLastToolOk: entry.ok,
    wsaiLastLatencyMs: entry.ms,
  });
}

export async function storePreview({ dataUrl, tabId, title, url, source }) {
  if (!dataUrl) return;
  const preview = await shrinkDataUrl(dataUrl);
  await chrome.storage.local.set({
    wsaiLastPreview: {
      dataUrl: preview,
      tabId: tabId ?? null,
      title: title || '',
      url: url || '',
      source: source || 'capture',
      at: Date.now(),
    },
  });
}

export async function captureTabPreview(tabId, source = 'auto') {
  const tab = await chrome.tabs.get(tabId);
  if (!tab?.windowId) return null;
  const prev = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  const prevId = prev[0]?.id;
  if (!tab.active) {
    await chrome.tabs.update(tabId, { active: true });
    await new Promise((r) => setTimeout(r, 60));
  }
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: PREVIEW_QUALITY,
    });
  } finally {
    if (prevId && prevId !== tabId) {
      await chrome.tabs.update(prevId, { active: true }).catch(() => {});
    }
  }
  await storePreview({
    dataUrl,
    tabId,
    title: tab.title || '',
    url: tab.url || '',
    source,
  });
  return dataUrl;
}

export async function captureActivePreview() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('Aucun onglet actif');
  await captureTabPreview(tab.id, 'manual');
  return { ok: true, tabId: tab.id, title: tab.title || '', url: tab.url || '' };
}

export async function maybeRefreshPreview(method, tabId, result, ok) {
  if (!ok || !VISUAL_METHODS.has(method)) return;
  try {
    if (method === 'screenshot' && result?.base64 && result?.mime) {
      const dataUrl = `data:${result.mime};base64,${result.base64}`;
      let title = '';
      let url = '';
      if (tabId != null) {
        try {
          const tab = await chrome.tabs.get(tabId);
          title = tab.title || '';
          url = tab.url || '';
        } catch {
          /* ignore */
        }
      }
      await storePreview({ dataUrl, tabId, title, url, source: 'screenshot' });
      return;
    }

    let targetId = tabId;
    if (method === 'new_tab' && result?.id != null) targetId = result.id;
    if (targetId == null) {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      targetId = active?.id;
    }
    if (targetId == null) return;
    // Slight delay so paint/navigation settles
    await new Promise((r) => setTimeout(r, method === 'navigate' || method === 'click' ? 180 : 40));
    await captureTabPreview(targetId, method);
  } catch {
    /* preview best-effort */
  }
}
