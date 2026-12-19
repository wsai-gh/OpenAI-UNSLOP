import { ExtSocket } from './ws.js';
import { route } from './router.js';
import { captureActivePreview } from './debug-state.js';

const socket = new ExtSocket({
  onCall: (method, tabId, params) => route(method, tabId, params),
});

let booted = false;

function boot() {
  if (booted) return;
  booted = true;
  chrome.alarms.create('wsai-keepalive', { periodInMinutes: 1 });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  socket.start();
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'wsai_capture_preview') return;
  captureActivePreview()
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  boot();
});

chrome.runtime.onStartup.addListener(() => {
  boot();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'wsai-keepalive') return;
  if (!socket.ws || socket.ws.readyState !== WebSocket.OPEN) {
    socket.connect();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.wsaiPort || changes.wsaiToken || changes.wsaiReconnectAt) {
    socket.stop();
    socket.start();
  }
});

boot();
