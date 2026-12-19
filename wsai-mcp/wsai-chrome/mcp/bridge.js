import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PORT } from '../server/src/config.js';

const base = `http://127.0.0.1:${PORT}`;
const entry = fileURLToPath(new URL('../server/src/index.js', import.meta.url));
let ownedBridge;
let starting;
process.once('exit', () => {
  if (ownedBridge?.exitCode === null && ownedBridge.signalCode === null) ownedBridge.kill();
});

async function isReady(token) {
  let response;
  try {
    response = await fetch(`${base}/v1/tools`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(1000),
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNRESET') return false;
    throw new Error(`Cannot reach WSAI bridge on ${base}: ${error.message}`, { cause: error });
  }
  if (response.status === 401) {
    throw new Error(`WSAI bridge on ${base} uses a different token or data directory.`);
  }
  if (!response.ok) throw new Error(`Port ${PORT} is occupied by a service that is not a healthy WSAI bridge (HTTP ${response.status}).`);
  const body = await response.json().catch(() => null);
  if (body?.ok !== true || !Array.isArray(body.tools)) {
    throw new Error(`Port ${PORT} is occupied by a service that is not a WSAI bridge.`);
  }
  return true;
}

async function startBridge(token) {
  if (await isReady(token)) return;
  if (!ownedBridge || ownedBridge.exitCode !== null || ownedBridge.signalCode !== null) {
    ownedBridge = spawn(process.execPath, [entry], {
      env: process.env,
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
    });
    ownedBridge.unref();
    ownedBridge.on('error', (error) => {
      console.error(`Cannot start WSAI bridge: ${error.message}`);
    });
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await isReady(token)) return;
    if (ownedBridge.exitCode !== null || ownedBridge.signalCode !== null) {
      throw new Error(`WSAI bridge exited before it became ready (code ${ownedBridge.exitCode}, signal ${ownedBridge.signalCode}).`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`WSAI bridge did not become ready on ${base} within 5 seconds.`);
}

export async function ensureBridge(token) {
  starting ??= startBridge(token).finally(() => { starting = undefined; });
  return starting;
}
