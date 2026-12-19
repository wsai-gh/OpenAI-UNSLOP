function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatLatency(ms) {
  if (ms == null || ms === '' || Number.isNaN(Number(ms))) return null;
  return `${Number(ms)} ms`;
}

function formatAgo(at) {
  if (!at) return '';
  const s = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (s < 5) return 'à l’instant';
  if (s < 60) return `il y a ${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `il y a ${m} min`;
  return `il y a ${Math.floor(m / 60)} h`;
}

function domain(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '');
    return host || 'une page';
  } catch {
    return 'une page';
  }
}

const PLUMBING_METHODS = new Set(['list_tabs', 'resolve_tab', 'get_url']);

function humanize(item) {
  const method = item?.method || '';
  const detail = item?.detail || '';
  let sentence;
  switch (method) {
    case 'navigate':
      sentence = 'Ouvre ' + domain(detail);
      break;
    case 'get_text':
      sentence = 'Lit le texte de la page';
      break;
    case 'snapshot':
      sentence = 'Repère les éléments de la page';
      break;
    case 'observe':
      sentence = 'Analyse la page';
      break;
    case 'find':
      sentence = detail ? `Cherche « ${detail} »` : 'Cherche un élément';
      break;
    case 'click':
      sentence = detail ? `Clique sur « ${detail} »` : 'Clique';
      break;
    case 'type':
      sentence = 'Écrit du texte';
      break;
    case 'press':
      sentence = detail ? `Appuie sur ${detail}` : 'Appuie sur une touche';
      break;
    case 'screenshot':
      sentence = 'Prend une photo de l’écran';
      break;
    case 'scroll':
      sentence = 'Fait défiler la page';
      break;
    case 'wait':
    case 'wait_navigation':
      sentence = 'Attend le chargement';
      break;
    case 'new_tab':
      sentence = 'Ouvre un onglet';
      break;
    case 'close_tab':
      sentence = 'Ferme un onglet';
      break;
    case 'activate_tab':
      sentence = 'Passe à un autre onglet';
      break;
    case 'back':
      sentence = 'Revient en arrière';
      break;
    case 'upload_file':
      sentence = 'Dépose un fichier';
      break;
    default:
      sentence = 'Action sur la page';
      break;
  }
  if (item?.ok === false) {
    return `N’a pas pu ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`;
  }
  return sentence;
}

async function kickReconnect() {
  const { wsaiPort } = await chrome.storage.local.get(['wsaiPort']);
  await chrome.storage.local.set({
    wsaiPort: wsaiPort || 17373,
    wsaiReconnectAt: Date.now(),
    wsaiLastError: '',
  });
  setTimeout(paint, 600);
}

function paintPreview(preview) {
  const img = document.getElementById('previewImg');
  const empty = document.getElementById('previewEmpty');
  const meta = document.getElementById('previewMeta');
  const title = document.getElementById('previewTitle');
  const url = document.getElementById('previewUrl');

  if (preview?.dataUrl) {
    img.src = preview.dataUrl;
    img.hidden = false;
    empty.hidden = true;
    meta.hidden = false;
    const when = formatAgo(preview.at);
    title.textContent = `${preview.title || 'Sans titre'}${when ? ` · ${when}` : ''}`;
    url.textContent = preview.url || '';
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    empty.hidden = false;
    meta.hidden = true;
  }
}

function paintActivity(items) {
  const ul = document.getElementById('activity');
  ul.innerHTML = '';
  const list = (Array.isArray(items) ? items : []).filter(
    (item) => !PLUMBING_METHODS.has(item?.method)
  );
  if (!list.length) {
    const li = document.createElement('li');
    li.style.display = 'block';
    li.style.color = 'var(--muted)';
    li.style.textAlign = 'center';
    li.textContent = 'Aucune action agent pour l’instant.';
    ul.appendChild(li);
    return;
  }
  for (const item of list.slice(0, 12)) {
    const li = document.createElement('li');
    const ago = formatAgo(item.at);
    li.innerHTML = `
      <span class="mark ${item.ok === false ? 'bad' : ''}"></span>
      <span class="sentence">${escapeHtml(humanize(item))}</span>
      <span class="ago">${escapeHtml(ago)}</span>
    `;
    ul.appendChild(li);
  }
}

async function paint() {
  const hero = document.getElementById('hero');
  const state = document.getElementById('state');
  const detail = document.getElementById('detail');
  const pulse = document.getElementById('pulse');
  const pulseText = document.getElementById('pulseText');
  const dot = document.getElementById('dot');
  const cta = document.getElementById('cta');

  if (typeof chrome === 'undefined' || !chrome.storage) {
    hero.classList.remove('live');
    state.textContent = 'Aperçu';
    detail.textContent = 'Ouvre ce panneau depuis Chrome.';
    cta.hidden = true;
    return;
  }

  const {
    wsaiConnected,
    wsaiLastError,
    wsaiLastLatencyMs,
    wsaiLastTool,
    wsaiLastToolOk,
    wsaiLastPreview,
    wsaiActivity,
  } = await chrome.storage.local.get([
    'wsaiConnected',
    'wsaiLastError',
    'wsaiLastLatencyMs',
    'wsaiLastTool',
    'wsaiLastToolOk',
    'wsaiLastPreview',
    'wsaiActivity',
  ]);

  if (wsaiConnected) {
    hero.classList.add('live');
    state.textContent = 'En ligne';
    detail.textContent = 'Connecté au bridge local.';
    const lat = formatLatency(wsaiLastLatencyMs);
    const bits = [];
    if (wsaiLastTool) {
      bits.push(wsaiLastToolOk === false ? `${wsaiLastTool} ✕` : wsaiLastTool);
    }
    if (lat) bits.push(lat);
    pulse.hidden = false;
    dot.className = wsaiLastToolOk === false ? 'dot warn' : 'dot on';
    pulseText.textContent = wsaiLastTool
      ? humanize({ method: wsaiLastTool, ok: wsaiLastToolOk })
      : 'Prêt';
    cta.hidden = true;
  } else {
    hero.classList.remove('live');
    state.textContent = 'Hors ligne';
    detail.textContent = wsaiLastError || 'Lance npm start — reconnexion auto.';
    pulse.hidden = true;
    cta.hidden = false;
    cta.disabled = false;
    cta.textContent = 'Relancer';
  }

  paintPreview(wsaiLastPreview);
  paintActivity(wsaiActivity);

  const tabs = await chrome.tabs.query({});
  document.getElementById('tabCount').textContent = String(tabs.length);
  const ul = document.getElementById('tabs');
  ul.innerHTML = '';

  if (!tabs.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'Aucun onglet ouvert.';
    empty.style.cursor = 'default';
    ul.appendChild(empty);
    return;
  }

  const ordered = [...tabs].sort((a, b) => Number(b.active) - Number(a.active));
  for (const t of ordered.slice(0, 40)) {
    const li = document.createElement('li');
    if (t.active) li.classList.add('active');
    li.innerHTML = `<span class="title">${escapeHtml(t.title || 'Sans titre')}</span><span class="url">${escapeHtml(t.url || '')}</span>`;
    li.addEventListener('click', async () => {
      await chrome.windows.update(t.windowId, { focused: true });
      await chrome.tabs.update(t.id, { active: true });
      setTimeout(paint, 200);
    });
    ul.appendChild(li);
  }
}

document.getElementById('opts').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('cta').addEventListener('click', () => kickReconnect());

document.getElementById('shot').addEventListener('click', async () => {
  const btn = document.getElementById('shot');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await chrome.runtime.sendMessage({ type: 'wsai_capture_preview' });
    if (!res?.ok) {
      document.getElementById('detail').textContent = res?.error || 'Capture impossible';
    }
  } catch (e) {
    document.getElementById('detail').textContent = e.message || String(e);
  }
  btn.disabled = false;
  btn.textContent = 'Capturer';
  await paint();
});

document.getElementById('clearActivity').addEventListener('click', async () => {
  await chrome.storage.local.set({ wsaiActivity: [] });
  await paint();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (
    changes.wsaiConnected ||
    changes.wsaiLastPreview ||
    changes.wsaiActivity ||
    changes.wsaiLastTool ||
    changes.wsaiLastError
  ) {
    paint();
  }
});

paint();
setInterval(paint, 4000);
