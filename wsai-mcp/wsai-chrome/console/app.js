const state = {
  sessionId: localStorage.getItem('wsaiSessionId') || '',
  settings: null,
  session: null,
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

function apiBase() {
  return '';
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `HTTP ${res.status}`);
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

function setPill(el, on, text) {
  el.textContent = text;
  el.classList.toggle('on', !!on);
  el.classList.toggle('off', on === false);
}

function renderMessages(messages = []) {
  const box = $('messages');
  box.innerHTML = '';
  if (!messages.length) {
    const empty = document.createElement('div');
    empty.className = 'bubble assistant';
    empty.textContent =
      'Exemples : « cherche en parallèle les tarifs de A, B et C » · « ouvre LinkedIn et LinkedIn Jobs, compare les 5 premiers postes ».';
    box.appendChild(empty);
    return;
  }
  for (const m of messages) {
    const div = document.createElement('div');
    div.className = `bubble ${m.role === 'user' ? 'user' : 'assistant'}`;
    div.textContent = m.content;
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

function renderBrief(session) {
  const brief = session?.brief;
  const body = $('briefBody');
  const meta = $('briefMeta');
  const go = $('btnGo');

  if (!brief) {
    body.innerHTML = '<p class="empty">Parle à gauche. Le brief apparaît ici.</p>';
    meta.textContent = 'En attente';
    go.disabled = true;
    return;
  }

  meta.textContent = brief.parallel ? `parallèle · ${brief.tasks.length} tâches` : `${brief.tasks.length} tâches`;
  const tasks = (brief.tasks || [])
    .map(
      (t) =>
        `<h3>${escapeHtml(t.title)}</h3>${
          t.startUrl ? `<div class="meta">${escapeHtml(t.startUrl)}</div>` : ''
        }<p>${escapeHtml(t.instructions)}</p>`,
    )
    .join('');
  body.innerHTML = `
    <strong>${escapeHtml(brief.title)}</strong>
    <p>${escapeHtml(brief.goal)}</p>
    ${
      brief.loop?.enabled
        ? `<p class="meta">Boucle ×${brief.loop.maxRounds}${
            brief.loop.until ? ` — ${escapeHtml(brief.loop.until)}` : ''
          }</p>`
        : ''
    }
    ${tasks}
  `;
  const cursorBlocked = state.settings?.mode === 'local' && state.settings?.localPath === 'cursor';
  const brainOk = !!state.settings?.ready && !cursorBlocked;
  go.disabled = !brainOk;
  if (cursorBlocked) {
    meta.textContent = 'Mode Cursor — pilote via MCP';
  }
}

function renderWorkers(run) {
  const ul = $('workers');
  const meta = $('runMeta');
  ul.innerHTML = '';
  if (!run) {
    meta.textContent = '—';
    ul.innerHTML = '<li class="empty" style="border:0;padding:0">Rien en cours.</li>';
    return;
  }
  meta.textContent = `${run.status} · tour ${run.round}/${run.maxRounds}`;
  for (const w of run.workers || []) {
    const li = document.createElement('li');
    const last = (w.log || [])[(w.log || []).length - 1];
    const st = w.success ? 'ok' : w.status === 'failed' || w.status === 'done' ? 'bad' : '';
    li.innerHTML = `
      <div class="title">${escapeHtml(w.title)} ${w.tabId != null ? `#${w.tabId}` : ''}</div>
      <div class="status ${st}">${escapeHtml(w.status)}${w.summary ? ` — ${escapeHtml(w.summary)}` : ''}</div>
      ${last ? `<div class="log">${escapeHtml(last.message || '')}</div>` : ''}
    `;
    ul.appendChild(li);
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fillSettingsForm(settings) {
  state.settings = settings;
  for (const el of document.querySelectorAll('input[name="mode"]')) {
    el.checked = el.value === settings.mode;
  }
  for (const el of document.querySelectorAll('input[name="localPath"]')) {
    el.checked = el.value === settings.localPath;
  }
  $('localPathField').hidden = settings.mode !== 'local';

  const sel = $('providerSelect');
  const keyProv = $('keyProvider');
  sel.innerHTML = '';
  keyProv.innerHTML = '';
  for (const p of settings.providers || []) {
    const o1 = document.createElement('option');
    o1.value = p.id;
    o1.textContent = p.label;
    if (p.id === settings.activeProviderId) o1.selected = true;
    sel.appendChild(o1);
    const o2 = o1.cloneNode(true);
    keyProv.appendChild(o2);
  }

  $('modelInput').value = settings.model || '';
  const active = (settings.providers || []).find((p) => p.id === settings.activeProviderId);
  const showBase = !!(active?.allowCustomBase || settings.activeProviderId === 'local');
  $('baseUrlLabel').hidden = !showBase;
  $('baseUrlInput').hidden = !showBase;
  $('baseUrlInput').value = settings.baseUrlOverride || '';

  const keys = $('keysList');
  keys.innerHTML = '';
  for (const p of settings.providers || []) {
    const k = settings.keys?.[p.id];
    if (!k?.present) continue;
    const row = document.createElement('div');
    row.className = 'key-row';
    row.innerHTML = `<span>${escapeHtml(p.label)} · ${escapeHtml(k.hint || '••••')}</span>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Supprimer';
    btn.addEventListener('click', async () => {
      await api(`/api/settings/key/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      await refreshSettings();
    });
    row.appendChild(btn);
    keys.appendChild(row);
  }

  setPill($('brainPill'), !!settings.ready, settings.ready ? 'Cerveau prêt' : 'Cerveau à configurer');
  renderBrief(state.session);
}

async function refreshSettings() {
  const data = await api('/api/settings');
  fillSettingsForm(data.settings);
}

async function refreshHealth() {
  try {
    const res = await fetch('/health');
    const data = await res.json();
    const live = !!data.extensionConnected;
    const n = data.extensions || data.clients?.length || (live ? 1 : 0);
    setPill(
      $('bridgePill'),
      live,
      live ? `Bridge · ${n} Chrome` : 'Extension hors ligne',
    );
    if (data.brain) fillSettingsForm(data.brain);
  } catch {
    setPill($('bridgePill'), false, 'Serveur hors ligne');
  }
}

async function ensureSession() {
  if (state.sessionId) {
    try {
      const data = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}`);
      state.session = data.session;
      renderMessages(state.session.messages);
      renderBrief(state.session);
      renderWorkers(state.session.run);
      return;
    } catch {
      /* new session */
    }
  }
  const data = await api('/api/sessions', { method: 'POST' });
  state.session = data.session;
  state.sessionId = data.session.id;
  localStorage.setItem('wsaiSessionId', state.sessionId);
  renderMessages([]);
  renderBrief(null);
  renderWorkers(null);
}

function startRunPoll() {
  stopRunPoll();
  state.pollTimer = setInterval(async () => {
    if (!state.sessionId) return;
    try {
      const data = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}`);
      state.session = data.session;
      renderWorkers(state.session.run);
      renderBrief(state.session);
      if (state.session.run?.status && state.session.run.status !== 'running') stopRunPoll();
    } catch {
      /* ignore */
    }
  }, 1200);
}

function stopRunPoll() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

$('btnSettings').addEventListener('click', () => {
  $('settingsDialog').showModal();
});

document.querySelectorAll('input[name="mode"]').forEach((el) => {
  el.addEventListener('change', async () => {
    const mode = document.querySelector('input[name="mode"]:checked')?.value;
    const localPath = document.querySelector('input[name="localPath"]:checked')?.value || 'api';
    const data = await api('/api/settings/mode', { method: 'POST', body: { mode, localPath } });
    fillSettingsForm(data.settings);
  });
});

document.querySelectorAll('input[name="localPath"]').forEach((el) => {
  el.addEventListener('change', async () => {
    const mode = document.querySelector('input[name="mode"]:checked')?.value || 'local';
    const localPath = document.querySelector('input[name="localPath"]:checked')?.value;
    const data = await api('/api/settings/mode', { method: 'POST', body: { mode, localPath } });
    fillSettingsForm(data.settings);
  });
});

$('providerSelect').addEventListener('change', async () => {
  const data = await api('/api/settings/provider', {
    method: 'POST',
    body: {
      providerId: $('providerSelect').value,
      model: $('modelInput').value || null,
      baseUrlOverride: $('baseUrlInput').value || null,
    },
  });
  fillSettingsForm(data.settings);
});

$('btnSaveKey').addEventListener('click', async () => {
  const status = $('keyStatus');
  status.hidden = false;
  status.className = 'status';
  status.textContent = 'Validation…';
  try {
    await api('/api/settings/provider', {
      method: 'POST',
      body: {
        providerId: $('keyProvider').value,
        baseUrlOverride: $('baseUrlInput').value || null,
      },
    });
    const data = await api('/api/settings/key', {
      method: 'POST',
      body: {
        providerId: $('keyProvider').value,
        apiKey: $('keyValue').value,
        baseUrlOverride: $('baseUrlInput').value || null,
        activate: true,
      },
    });
    $('keyValue').value = '';
    fillSettingsForm(data.settings);
    status.className = 'status ok';
    status.textContent = 'Clé validée et enregistrée.';
  } catch (e) {
    status.className = 'status bad';
    status.textContent = e.message || String(e);
  }
});

$('chatForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = $('chatInput').value.trim();
  if (!text) return;
  $('btnSend').disabled = true;
  try {
    if (!state.sessionId) await ensureSession();
    $('chatInput').value = '';
    state.session.messages = [...(state.session.messages || []), { role: 'user', content: text }];
    renderMessages(state.session.messages);
    const data = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/chat`, {
      method: 'POST',
      body: { message: text },
    });
    state.session = data.session;
    renderMessages(state.session.messages);
    renderBrief(state.session);
  } catch (e) {
    alert(e.message || String(e));
  } finally {
    $('btnSend').disabled = false;
  }
});

$('btnGo').addEventListener('click', async () => {
  $('btnGo').disabled = true;
  $('btnGo').textContent = 'En cours…';
  try {
    startRunPoll();
    const data = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/go`, {
      method: 'POST',
      body: {},
    });
    state.session = data.session;
    renderWorkers(state.session.run);
    renderBrief(state.session);
  } catch (e) {
    alert(e.message || String(e));
  } finally {
    $('btnGo').textContent = 'Go';
    renderBrief(state.session);
    stopRunPoll();
  }
});

async function boot() {
  await refreshHealth();
  try {
    await refreshSettings();
    await ensureSession();
  } catch (e) {
    console.warn(e);
  }
  setInterval(refreshHealth, 4000);
}

boot();
