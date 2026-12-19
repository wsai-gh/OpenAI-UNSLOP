import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const dataDir = mkdtempSync(join(tmpdir(), 'wsai-chrome-test-'));
process.env.WSAI_DATA_DIR = dataDir;
const { WsHub } = await import('../server/src/ws-hub.js');
const { createHttpHandler } = await import('../server/src/http-api.js');
const { loadOrCreateToken } = await import('../server/src/config.js');
const token = loadOrCreateToken();
const origin = `chrome-extension://${'a'.repeat(32)}`;

async function fixture(t) {
  const hub = new WsHub();
  const server = http.createServer(createHttpHandler(hub));
  hub.attach(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    clearInterval(hub.pingTimer);
    for (const client of hub.wss.clients) client.terminate();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    hub.wss.close();
  });
  return { hub, port, base };
}

async function extension(port, handle) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ext?token=${token}`, { origin });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', instanceId: crypto.randomUUID(), version: 'test' }));
  ws.on('message', async (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type !== 'call') return;
    const data = await handle(msg);
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, data }));
  });
  return ws;
}

test('HTTP rejects foreign hosts/origins and unauthenticated calls', async (t) => {
  const { base } = await fixture(t);
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await (await fetch(`${base}/health`)).json()).brain, undefined);
  assert.equal((await fetch(`${base}/v1/tools`)).status, 401);
  assert.equal((await fetch(`${base}/v1/tools`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
  const hostileHostStatus = await new Promise((resolve, reject) => {
    const request = http.get(base, { headers: { Host: 'attacker.example' } }, (response) => {
      response.resume(); resolve(response.statusCode);
    });
    request.on('error', reject);
  });
  assert.equal(hostileHostStatus, 403);
  const hostile = await fetch(`${base}/v1/tools`, { headers: { Origin: 'https://attacker.example', Authorization: `Bearer ${token}` } });
  assert.equal(hostile.status, 403);
  assert.equal(hostile.headers.get('access-control-allow-origin'), null);
});

test('HTTP returns useful errors for malformed and oversized JSON', async (t) => {
  const { base } = await fixture(t);
  const options = { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } };
  assert.equal((await fetch(`${base}/v1/tools/list_tabs`, { ...options, body: '{' })).status, 400);
  assert.equal((await fetch(`${base}/v1/tools/list_tabs`, { ...options, body: 'x'.repeat(20 * 1024 * 1024 + 1) })).status, 413);
});

test('WebSocket requires a pairing token', async (t) => {
  const { port } = await fixture(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ext?token=incorrect`, { origin });
  const error = await new Promise((resolve) => ws.on('error', resolve));
  assert.match(error.message, /401/);
});

test('same-tab requests run sequentially and duplicate IDs across profiles are rejected', async (t) => {
  const { hub, port } = await fixture(t);
  let active = 0;
  let maximum = 0;
  const handler = async (msg) => {
    if (msg.method === 'list_tabs') return { tabs: [{ id: 7, title: 'Fixture' }] };
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((r) => setTimeout(r, 20));
    active--;
    return { value: msg.params.value };
  };
  const a = await extension(port, handler);
  t.after(() => a.terminate());
  await hub.call('list_tabs', null);
  const values = await Promise.all([
    hub.call('get_text', 7, { value: 'first' }), hub.call('get_text', 7, { value: 'second' }),
  ]);
  assert.deepEqual(values, [{ value: 'first' }, { value: 'second' }]);
  assert.equal(maximum, 1);
  const b = await extension(port, handler);
  t.after(() => b.terminate());
  const listed = await hub.call('list_tabs', null);
  assert.equal(listed.tabs.length, 2);
  await assert.rejects(hub.call('get_text', 7), /Ambiguous tabId/);
  assert.deepEqual(await hub.call('get_text', 7, { clientId: listed.tabs[0].clientId, value: 'selected' }), { value: 'selected' });
});

test('stdio MCP initializes, lists tools and calls through the authenticated bridge', async (t) => {
  const { port } = await fixture(t);
  const ws = await extension(port, async () => ({ tabs: [{ id: 42, title: 'MCP fixture' }] }));
  t.after(() => ws.terminate());
  const client = new Client({ name: 'wsai-test-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../mcp/index.js', import.meta.url))],
    env: { ...process.env, WSAI_PORT: String(port), WSAI_DATA_DIR: dataDir },
  });
  t.after(() => client.close());
  await client.connect(transport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === 'snapshot'));
  assert.ok(tools.tools.some((tool) => tool.name === 'upload_file'));
  const result = await client.callTool({ name: 'list_tabs', arguments: {} });
  assert.notEqual(result.isError, true);
  const body = JSON.parse(result.content[0].text);
  assert.equal(body.data.tabs[0].title, 'MCP fixture');
});

test('stdio MCP starts and owns a bridge when none is running', async (t) => {
  const isolatedData = mkdtempSync(join(tmpdir(), 'wsai-autostart-test-'));
  t.after(() => rmSync(isolatedData, { recursive: true, force: true }));
  const reservation = http.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));

  const client = new Client({ name: 'wsai-autostart-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../mcp/index.js', import.meta.url))],
    env: { ...process.env, WSAI_PORT: String(port), WSAI_DATA_DIR: isolatedData },
  });
  try {
    await client.connect(transport);
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.extensionConnected, false);
  } finally {
    await client.close();
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(250) });
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail('MCP-owned bridge kept running after the MCP client closed');
});

test('cold start waits for the first paired extension and lists once', async (t) => {
  const {hub, port} = await fixture(t);
  let calls = 0;
  const first = hub.call('list_tabs', null, {}, 2000);
  const ws = await extension(port, async () => {
    calls++;
    return {tabs: [{id: 100, title: 'Cold start'}]};
  });
  t.after(() => ws.terminate());
  assert.equal((await first).tabs[0].title, 'Cold start');
  assert.equal(calls, 1);
  assert.equal(hub.wss.listenerCount('paired-extension'), 0);
});

test('MCP inventory waits through a delayed authenticated extension handshake', async (t) => {
  const {port, hub} = await fixture(t);
  const client = new Client({ name: 'reconnect-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../mcp/index.js', import.meta.url))],
    env: { ...process.env, WSAI_PORT: String(port), WSAI_DATA_DIR: dataDir },
  });
  t.after(() => client.close());
  await client.connect(transport);
  const first = client.callTool({name: 'list_tabs', arguments: {}});
  const deadline = Date.now() + 2000;
  while (!hub.wss.listenerCount('paired-extension') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(hub.wss.listenerCount('paired-extension'), 1);
  const ws = await extension(port, async () => ({tabs: [{id: 123, title: 'Ready'}]}));
  t.after(() => ws.terminate());
  const result = await first;
  assert.notEqual(result.isError, true);
  assert.equal(JSON.parse(result.content[0].text).data.tabs[0].id, 123);
});

test('missing extension times out cleanly, never queues actions or late reads', async (t) => {
  const {hub} = await fixture(t);
  const disconnected = {code: 'extension_disconnected'};
  await assert.rejects(hub.call('click', 1), disconnected);
  assert.equal(hub.wss.listenerCount('paired-extension'), 0);
  await assert.rejects(hub.call('list_tabs', null, {}, 20), disconnected);
  assert.equal(hub.wss.listenerCount('paired-extension'), 0);
  hub.startedAt -= 10000;
  const late = hub.call('list_tabs', null);
  assert.equal(hub.wss.listenerCount('paired-extension'), 0);
  await assert.rejects(late, disconnected);
});

test.after(() => rmSync(dataDir, { recursive: true, force: true }));
