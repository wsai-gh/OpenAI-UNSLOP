// Dev helper: options.html?reload=1 forces SW refresh after code changes
if (typeof chrome !== 'undefined' && chrome.runtime && /[?&]reload=1\b/.test(location.search)) {
  chrome.runtime.reload();
}

let initialSettingsLoaded = false;
function setFlash(text, kind = 'idle') {
  const el = document.getElementById('status');
  if (!text) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.className = `status ${kind}`;
  el.textContent = text;
}

async function kick() {
  const port = Number(document.getElementById('port').value) || 17373;
  const token = document.getElementById('token').value.trim();
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token)) {
    setFlash('Enter a valid port and the 64-character bridge token.', 'error');
    return;
  }
  await chrome.storage.local.set({
    wsaiToken: token,
    wsaiPort: port,
    wsaiLastError: '',
    wsaiReconnectAt: Date.now(),
  });
  setFlash('Reconnexion…', 'ok');
  setTimeout(refresh, 700);
}

async function refresh() {
  if (typeof chrome !== 'undefined' && chrome.storage) {
    const { wsaiToken } = await chrome.storage.local.get(['wsaiToken']);
    const input = document.getElementById('token');
    if (document.activeElement !== input && !input.value) input.value = wsaiToken || '';
  }
  const stage = document.getElementById('stage');
  const state = document.getElementById('state');
  const detail = document.getElementById('detail');
  const cta = document.getElementById('cta');
  const dot = document.getElementById('dot');

  if (typeof chrome === 'undefined' || !chrome.storage) {
    state.textContent = 'Aperçu';
    detail.textContent = 'Charge cette page depuis l’extension Chrome.';
    cta.hidden = true;
    return;
  }

  const { wsaiPort, wsaiConnected, wsaiLastError } = await chrome.storage.local.get([
    'wsaiPort',
    'wsaiConnected',
    'wsaiLastError',
  ]);

  if (!initialSettingsLoaded) {
    document.getElementById('port').value = wsaiPort || 17373;
    initialSettingsLoaded = true;
  }

  if (wsaiConnected) {
    stage.classList.add('live');
    dot.className = 'dot on';
    state.textContent = 'En ligne';
    detail.textContent = 'Connecté au bridge local.';
    cta.hidden = true;
  } else {
    stage.classList.remove('live');
    dot.className = 'dot';
    state.textContent = 'Hors ligne';
    detail.textContent = wsaiLastError || 'Ouvre ton client MCP ou lance npm start — ça se reconnecte tout seul.';
    cta.hidden = false;
    cta.textContent = 'Relancer';
  }
}

document.getElementById('cta').addEventListener('click', kick);

document.getElementById('save').addEventListener('click', async () => {
  await kick();
  setFlash('Port enregistré.', 'ok');
});

refresh();
setInterval(refresh, 1500);
