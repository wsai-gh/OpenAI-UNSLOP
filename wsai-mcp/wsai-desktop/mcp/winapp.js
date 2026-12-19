import { spawn } from 'node:child_process';

const MAX_OUTPUT = 4 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

export class WinAppError extends Error {
  constructor(message, { code = 'winapp_error', details } = {}) {
    super(message);
    this.name = 'WinAppError';
    this.code = code;
    this.details = details;
  }
}

function parseOutput(stdout, stderr, exitCode) {
  let data;
  try {
    data = JSON.parse(stdout.trim());
  } catch {
    const diagnostic = stderr.trim().slice(0, 1000);
    throw new WinAppError(diagnostic || 'winapp did not return JSON.', {
      code: 'invalid_winapp_output',
      details: { exitCode },
    });
  }
  if (exitCode !== 0) {
    let failure;
    try { failure = JSON.parse(stderr.trim()); } catch { /* Keep the original diagnostic. */ }
    throw new WinAppError(
      failure?.message || failure?.error?.message || data?.message || stderr.trim().slice(0, 1000) || `winapp exited with ${exitCode}.`,
      { code: failure?.code || failure?.error?.code || data?.code || 'winapp_failed', details: data },
    );
  }
  return data;
}

export function createWinAppRunner({ command = process.env.WSAI_WINAPP_PATH || 'winapp', spawnProcess = spawn } = {}) {
  return async function runUi(args) {
    if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
      throw new TypeError('winapp arguments must be an array of strings.');
    }
    return new Promise((resolve, reject) => {
      const child = spawnProcess(command, ['ui', ...args, '--json'], {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: '1' },
      });
      let stdout = '';
      let stderr = '';
      let finished = false;
      const timer = setTimeout(() => {
        child.kill();
        fail(new WinAppError('winapp timed out.', { code: 'timeout' }));
      }, TIMEOUT_MS);
      function fail(error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(error);
      }
      function append(channel, chunk) {
        if (finished) return;
        const value = String(chunk);
        if (stdout.length + stderr.length + value.length > MAX_OUTPUT) {
          child.kill();
          fail(new WinAppError('winapp output exceeded 4 MiB.', { code: 'output_too_large' }));
          return;
        }
        if (channel === 'stdout') stdout += value;
        else stderr += value;
      }
      child.stdout.on('data', (chunk) => append('stdout', chunk));
      child.stderr.on('data', (chunk) => append('stderr', chunk));
      child.on('error', (error) => fail(new WinAppError(
        error.code === 'ENOENT' ? 'winapp is missing. Run the Windows setup script.' : error.message,
        { code: error.code === 'ENOENT' ? 'winapp_missing' : 'winapp_spawn_failed' },
      )));
      child.on('close', (exitCode) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { resolve(parseOutput(stdout, stderr, exitCode)); }
        catch (error) { reject(error); }
      });
    });
  };
}

export function windowArgs(hwnd) {
  if (!Number.isSafeInteger(hwnd) || hwnd <= 0) throw new TypeError('hwnd must be a positive integer.');
  return ['--window', String(hwnd)];
}
