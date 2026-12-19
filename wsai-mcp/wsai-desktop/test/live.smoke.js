import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

if (process.platform !== 'win32') throw new Error('The live UI Automation test requires Windows.');

const project = fileURLToPath(new URL('./live-fixture/LiveFixture.csproj', import.meta.url));
const fixtureExe = fileURLToPath(new URL('./live-fixture/bin/Release/net10.0-windows/LiveFixture.exe', import.meta.url));
const serverEntry = fileURLToPath(new URL('../mcp/index.js', import.meta.url));
const build = spawnSync('dotnet', ['build', project, '-c', 'Release'], {
  windowsHide: true,
  encoding: 'utf8',
  timeout: 120_000,
});
if (build.error || build.status !== 0) {
  throw new Error(`Fixture build failed: ${build.error?.message || build.stderr || build.stdout}`);
}

const fixture = spawn(fixtureExe, [], { windowsHide: true, stdio: 'ignore' });
const client = new Client({ name: 'wsai-desktop-live-test', version: '1.0.0' });

async function call(name, args) {
  const response = await client.callTool({ name, arguments: args });
  const output = response.content.find((item) => item.type === 'text')?.text;
  if (response.isError) throw new Error(`${name}: ${output}`);
  if (!output) throw new Error(`${name} returned no JSON.`);
  return JSON.parse(output);
}

async function findFixtureWindow() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const windows = await call('desktop_list_windows', { app: 'WSAI Desktop Live Fixture' });
    const window = windows.find((item) => item.processId === fixture.pid);
    if (window) return window;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('The offscreen fixture did not expose a window.');
}

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverEntry] }));
  const window = await findFixtureWindow();
  const hwnd = window.hwnd;
  assert.equal(window.isForeground, false, 'The fixture should remain in the background.');

  const inspected = await call('desktop_inspect', { hwnd, interactive: true });
  const controls = inspected.windows[0]?.elements || [];
  assert.ok(controls.some((item) => item.selector === 'InputField'));
  assert.ok(controls.some((item) => item.selector === 'ApplyButton'));
  const searched = await call('desktop_search', { hwnd, query: 'InputField' });
  assert.equal(searched.matchCount, 1);
  assert.equal((await call('desktop_get_value', { hwnd, selector: 'InputField' })).text, 'before');

  await call('desktop_set_value', { hwnd, selector: 'InputField', value: 'live test passed' });
  assert.equal((await call('desktop_get_value', { hwnd, selector: 'InputField' })).text, 'live test passed');
  await call('desktop_invoke', { hwnd, selector: 'ApplyButton', action: 'invoke' });
  const waited = await call('desktop_wait_for', {
    hwnd, selector: 'ResultLabel', value: 'live test passed', timeoutMs: 3000,
  });
  assert.equal(waited.found, true);
  assert.equal((await call('desktop_get_value', { hwnd, selector: 'ResultLabel' })).text, 'live test passed');
  assert.equal((await call('desktop_get_value', { hwnd, selector: 'ActivationLabel' })).text, 'Activations=0');
  const after = await findFixtureWindow();
  assert.equal(after.isForeground, false, 'The fixture unexpectedly took focus.');

  await call('desktop_invoke', { hwnd, selector: 'Close', action: 'invoke' });
  console.log(`Live UI Automation passed (HWND ${hwnd}, no activation).`);
} finally {
  await client.close().catch(() => {});
  if (fixture.exitCode === null) fixture.kill();
}
