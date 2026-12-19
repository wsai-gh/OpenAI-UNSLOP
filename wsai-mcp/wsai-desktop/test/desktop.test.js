import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { createDesktopServer } from '../mcp/index.js';
import { createWinAppRunner, windowArgs } from '../mcp/winapp.js';

test('MCP exposes quiet operations and routes to an exact HWND', async () => {
  const calls = [];
  const server = createDesktopServer(async (args) => {
    calls.push(args);
    if (args.length === 1 && args[0] === 'list-windows') return [{ hwnd: 1234, isForeground: false }];
    return { ok: true };
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
      'desktop_get_value', 'desktop_inspect', 'desktop_invoke', 'desktop_list_windows',
      'desktop_search', 'desktop_set_value', 'desktop_wait_for',
    ]);
    await client.callTool({ name: 'desktop_list_windows', arguments: { app: 'Notepad' } });
    await client.callTool({ name: 'desktop_inspect', arguments: { hwnd: 1234, interactive: true } });
    await client.callTool({ name: 'desktop_set_value', arguments: { hwnd: 1234, selector: 'Search', value: 'Bonjour' } });
    await client.callTool({ name: 'desktop_invoke', arguments: { hwnd: 1234, selector: 'Save', action: 'invoke' } });
    assert.deepEqual(calls, [
      ['list-windows', '--app', 'Notepad'],
      ['inspect', '--window', '1234', '--interactive'],
      ['list-windows'],
      ['set-value', 'Search', 'Bonjour', '--window', '1234'],
      ['list-windows'],
      ['invoke', 'Save', '--window', '1234', '--action', 'invoke'],
    ]);
  } finally {
    await client.close();
    await server.close();
  }
});

test('MCP refuses to change a foreground window', async () => {
  const calls = [];
  const server = createDesktopServer(async (args) => {
    calls.push(args);
    return [{ hwnd: 1234, isForeground: true }];
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const response = await client.callTool({
      name: 'desktop_set_value', arguments: { hwnd: 1234, selector: 'Search', value: 'Bonjour' },
    });
    assert.equal(response.isError, true);
    assert.equal(JSON.parse(response.content[0].text).error.code, 'foreground_window');
    assert.deepEqual(calls, [['list-windows']]);
  } finally {
    await client.close();
    await server.close();
  }
});

test('MCP turns a winapp failure into an actionable tool error', async () => {
  const server = createDesktopServer(async () => { throw Object.assign(new Error('Window closed.'), { code: 'stale_window' }); });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const response = await client.callTool({ name: 'desktop_get_value', arguments: { hwnd: 12, selector: 'Name' } });
    assert.equal(response.isError, true);
    assert.deepEqual(JSON.parse(response.content[0].text), {
      error: { code: 'stale_window', message: 'Window closed.' },
    });
  } finally {
    await client.close();
    await server.close();
  }
});

test('stdio entry starts and lists tools without touching the desktop', async () => {
  const entry = fileURLToPath(new URL('../mcp/index.js', import.meta.url));
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry] });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.equal(listed.tools.length, 7);
  } finally {
    await client.close();
  }
});

test('runner uses argv without a shell and parses winapp JSON', async () => {
  let invocation;
  const runUi = createWinAppRunner({ command: 'fake-winapp', spawnProcess(command, args, options) {
    invocation = { command, args, options };
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), kill() {},
    });
    queueMicrotask(() => {
      child.stdout.write('{"windows":[{"hwnd":1234}]}');
      child.emit('close', 0);
    });
    return child;
  } });
  assert.deepEqual(await runUi(['list-windows']), { windows: [{ hwnd: 1234 }] });
  assert.equal(invocation.command, 'fake-winapp');
  assert.deepEqual(invocation.args, ['ui', 'list-windows', '--json']);
  assert.equal(invocation.options.shell, false);
  assert.equal(invocation.options.windowsHide, true);
  assert.equal(invocation.options.env.WINAPP_CLI_TELEMETRY_OPTOUT, '1');
});

test('runner reports a missing CLI and rejects invalid HWNDs', async () => {
  const runUi = createWinAppRunner({ spawnProcess() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), kill() {},
    });
    queueMicrotask(() => child.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' })));
    return child;
  } });
  await assert.rejects(runUi(['list-windows']), { code: 'winapp_missing' });
  assert.throws(() => windowArgs(0), /positive integer/);
});
