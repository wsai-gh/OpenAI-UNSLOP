import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import http from 'node:http';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'wsai-browser-'));
let context, bridge, client;
const fixture = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><title>WSAI browser fixture</title><h1>Browser fixture</h1><label for="name">Name</label><input id="name"><button onclick="document.querySelector(\'#result\').textContent = \'Saved \' + document.querySelector(\'#name\').value">Save</button><p id="result">Waiting</p>');
});
const reservation = http.createServer();
try {
  fixture.listen(0, '127.0.0.1');
  reservation.listen(0, '127.0.0.1');
  await Promise.all([once(fixture, 'listening'), once(reservation, 'listening')]);
  const port = reservation.address().port;
  await new Promise((r) => reservation.close(r));
  const env = { ...process.env, WSAI_PORT: String(port), WSAI_DATA_DIR: join(temp, 'data') };
  bridge = spawn(process.execPath, [join(root, 'server/src/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let errors = '';
  bridge.stderr.on('data', (c) => { errors += c; });
  const base = `http://127.0.0.1:${port}`;
  async function until(check, message) {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      try { const result = await check(); if (result) return result; } catch {}
      if (bridge.exitCode !== null) throw new Error(`Bridge exited: ${errors}`);
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(message + errors);
  }
  await until(() => fetch(`${base}/health`).then((r) => r.ok), 'Bridge did not start');
  const token = readFileSync(join(temp, 'data/bridge-token'), 'utf8').trim();
  const extension = resolve(root, 'extension');
  const launchOptions = {
    channel: 'chromium', headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  };
  context = await chromium.launchPersistentContext(join(temp, 'profile'), launchOptions);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 30000 });
  const extensionId = new URL(worker.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.locator('summary').click();
  await options.locator('#token').fill(token);
  await options.locator('#port').fill(String(port));
  await options.locator('#save').click();
  try {
    await until(async () => (await (await fetch(`${base}/health`)).json()).extensionConnected, 'Extension did not pair');
  } catch (error) {
    const state = await worker.evaluate(() => chrome.storage.local.get(['wsaiPort', 'wsaiConnected', 'wsaiLastError']));
    throw new Error(`${error.message}; extension status: ${JSON.stringify(state)}`);
  }

  client = new Client({ name: 'wsai-browser-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'mcp/index.js')], env }));
  let lastResult;
  async function tool(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    lastResult = result;
    assert.notEqual(result.isError, true, JSON.stringify(result));
    return JSON.parse(result.content[0].text).data;
  }
  const created = await tool('new_tab', { url: `http://127.0.0.1:${fixture.address().port}/`, active: true });
  const tabId = created.id;
  await tool('wait', { tabId, selector: '#name', timeoutMs: 10000 });
  const snapshot = await tool('snapshot', { tabId });
  const field = snapshot.tree.find((el) => el.tag === 'input' || el.role === 'textbox');
  assert.ok(field?.ref, JSON.stringify(snapshot));
  await tool('type', { tabId, ref: field.ref, text: 'Public test' });
  await tool('click', { tabId, query: 'Save', role: 'button' });
  const text = await tool('get_text', { tabId });
  assert.match(text.text, /Saved Public test/);
  const shot = await tool('screenshot', { tabId, format: 'png' });
  assert.ok(lastResult.content.some((block) => block.type === 'image' && block.mimeType === 'image/png'));
  assert.ok(existsSync(shot.path));
  assert.ok(readFileSync(shot.path).length > 100);
  await tool('close_tab', { tabId });
  await context.close();
  await until(async () => !(await (await fetch(`${base}/health`)).json()).extensionConnected, 'Browser disconnect was not detected');
  context = await chromium.launchPersistentContext(join(temp, 'profile'), launchOptions);
  await until(async () => (await (await fetch(`${base}/health`)).json()).extensionConnected, 'Extension did not reconnect after browser restart');
  console.log('Real Chromium extension: pairing, MCP, snapshot, type, click, text, screenshot, close and restart reconnection passed.');
} finally {
  await client?.close();
  await context?.close();
  if (bridge && bridge.exitCode === null) { bridge.kill(); await once(bridge, 'exit'); }
  fixture.closeAllConnections();
  await new Promise((r) => fixture.close(r));
  rmSync(temp, { recursive: true, force: true });
}
