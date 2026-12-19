import { timingSafeEqual } from 'node:crypto';
import { PORT, loadOrCreateToken } from './config.js';

export function isLocalAddress(addr) {
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1'
  );
}

export function isLocalRequest(req) {
  if (!isLocalAddress(req.socket?.remoteAddress)) return false;
  const port = req.socket?.localPort || PORT;
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (!allowed.includes(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
  return allowed.some((host) => origin === `http://${host}`);
}

export function checkBearer(req, token = loadOrCreateToken()) {
  const a = Buffer.from(req.headers.authorization || '');
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function checkSocketToken(url, token = loadOrCreateToken()) {
  const a = Buffer.from(url.searchParams.get('token') || '');
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isConsoleRequest(req) {
  return req.headers['sec-fetch-site'] === 'same-origin' &&
    req.headers['sec-fetch-mode'] !== 'navigate';
}
