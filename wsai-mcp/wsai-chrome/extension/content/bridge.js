(() => {
  if (window.__WSAI_BRIDGE__) return;
  window.__WSAI_BRIDGE__ = true;
  window.__WSAI_CONTENT_VERSION__ = 3;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      try {
        if (!msg || !msg.type) throw Object.assign(new Error('message invalide'), { code: 'invalid_args' });

        if (msg.type === 'wsai_ping') {
          sendResponse({ ok: true, pong: true, version: window.__WSAI_CONTENT_VERSION__ || 0 });
          return;
        }

        if (msg.type === 'wsai_snapshot') {
          const data = window.__WSAI__.buildSnapshot(msg.params || {});
          sendResponse(data);
          return;
        }

        if (msg.type === 'wsai_get_text') {
          sendResponse(window.__WSAI__.getText(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_find') {
          sendResponse(window.__WSAI__.findElements(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_audit') {
          sendResponse(window.__WSAI__.auditPage(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_click') {
          sendResponse(await window.__WSAI__.click(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_type') {
          sendResponse(await window.__WSAI__.type(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_press') {
          sendResponse(await window.__WSAI__.press(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_scroll') {
          sendResponse(await window.__WSAI__.scroll(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_wait') {
          sendResponse(await window.__WSAI__.waitSelector(msg.params || {}));
          return;
        }

        if (msg.type === 'wsai_upload_file') {
          sendResponse(await window.__WSAI__.uploadFile(msg.params || {}));
          return;
        }

        throw Object.assign(new Error(`type inconnu: ${msg.type}`), { code: 'unknown_tool' });
      } catch (e) {
        sendResponse({
          __error: true,
          code: e.code || 'extension_error',
          message: e.message || String(e),
        });
      }
    })();
    return true;
  });
})();
