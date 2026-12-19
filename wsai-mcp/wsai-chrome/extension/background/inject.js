const CONTENT_FILES = [
  'content/snapshot.js',
  'content/actions.js',
  'content/bridge.js',
];

/** Bump when content scripts change so ensureContentScript reinjects after extension reload. */
export const CONTENT_VERSION = 3;

const BLOCKED = /^(chrome|chrome-extension|devtools|edge|about|chrome-search):/i;

export function isInjectable(url) {
  if (!url) return false;
  if (BLOCKED.test(url)) return false;
  if (url.startsWith('https://chrome.google.com/webstore')) return false;
  if (url.startsWith('https://chromewebstore.google.com')) return false;
  return /^https?:|^file:/.test(url);
}

export async function ensureContentScript(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) {
    const err = new Error(`Onglet ${tabId} introuvable`);
    err.code = 'tab_not_found';
    throw err;
  }
  if (!isInjectable(tab.url || '')) {
    const err = new Error(`Impossible d'injecter dans ${tab.url || '(url vide)'}`);
    err.code = 'cannot_inject';
    throw err;
  }

  let needInject = true;
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'wsai_ping' });
    if (pong?.ok && pong?.version === CONTENT_VERSION) needInject = false;
  } catch {
    needInject = true;
  }

  if (!needInject) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        try {
          delete window.__WSAI_ACTIONS__;
          delete window.__WSAI_SNAPSHOT__;
          delete window.__WSAI_BRIDGE__;
          delete window.__WSAI_CONTENT_VERSION__;
        } catch {
          /* ignore */
        }
      },
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: CONTENT_FILES,
    });
  } catch (e) {
    const err = new Error(e.message || 'cannot_inject');
    err.code = 'cannot_inject';
    throw err;
  }

  const pong = await chrome.tabs.sendMessage(tabId, { type: 'wsai_ping' }).catch(() => null);
  if (!pong?.ok) {
    const err = new Error('Content script ne repond pas apres inject');
    err.code = 'cannot_inject';
    throw err;
  }
}

export async function sendToTab(tabId, message) {
  await ensureContentScript(tabId);
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
    const err = new Error(e.message || 'sendMessage failed');
    err.code = 'cannot_inject';
    throw err;
  }
  if (res && res.__error) {
    const err = new Error(res.message || 'content error');
    err.code = res.code || 'extension_error';
    throw err;
  }
  return res;
}
