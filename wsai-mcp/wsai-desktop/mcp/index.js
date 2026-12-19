#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createWinAppRunner, windowArgs, WinAppError } from './winapp.js';

const hwndSchema = z.number().int().positive().safe().describe('Handle from desktop_list_windows.');
const selectorSchema = z.string().trim().min(1).max(500).describe('AutomationId or fresh slug from inspect/search.');

function result(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

function register(server, name, description, schema, handler) {
  server.tool(name, description, schema, async (args) => {
    try { return result(await handler(args)); }
    catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({
          error: { code: error.code || 'desktop_error', message: error.message },
        }) }],
      };
    }
  });
}

export function createDesktopServer(runUi = createWinAppRunner()) {
  const server = new McpServer({ name: 'wsai-desktop', version: '0.1.0' });

  async function runBackgroundAction(hwnd, args) {
    const windows = await runUi(['list-windows']);
    const target = Array.isArray(windows) ? windows.find((window) => window.hwnd === hwnd) : undefined;
    if (!target) throw new WinAppError('Window closed or is no longer visible. List windows again.', { code: 'window_not_found' });
    if (target.isForeground !== false) {
      throw new WinAppError('This window is in the foreground. Switch to another app before changing it.', { code: 'foreground_window' });
    }
    return runUi(args);
  }

  register(server, 'desktop_list_windows',
    'List visible Windows application windows and their HWNDs without changing focus.',
    { app: z.string().trim().min(1).max(200).optional() },
    ({ app }) => runUi(['list-windows', ...(app ? ['--app', app] : [])]));

  register(server, 'desktop_inspect',
    'Inspect UI Automation controls in one exact window without foregrounding it.',
    { hwnd: hwndSchema, depth: z.number().int().min(1).max(8).optional(), interactive: z.boolean().optional() },
    ({ hwnd, depth, interactive }) => runUi([
      'inspect', ...windowArgs(hwnd),
      ...(depth ? ['--depth', String(depth)] : []),
      ...(interactive ? ['--interactive'] : []),
    ]));

  register(server, 'desktop_search',
    'Find controls by name or AutomationId inside one exact window.',
    { hwnd: hwndSchema, query: selectorSchema, max: z.number().int().min(1).max(50).optional() },
    ({ hwnd, query, max }) => runUi(['search', query, ...windowArgs(hwnd), ...(max ? ['--max', String(max)] : [])]));

  register(server, 'desktop_get_value',
    'Read one Windows control value using UI Automation; does not move focus.',
    { hwnd: hwndSchema, selector: selectorSchema },
    ({ hwnd, selector }) => runUi(['get-value', selector, ...windowArgs(hwnd)]));

  register(server, 'desktop_set_value',
    'Set one editable control via UI Automation ValuePattern; no keyboard input or focus change. Fails when unsupported.',
    { hwnd: hwndSchema, selector: selectorSchema, value: z.string().max(20_000) },
    ({ hwnd, selector, value }) => runBackgroundAction(hwnd, ['set-value', selector, value, ...windowArgs(hwnd)]));

  register(server, 'desktop_invoke',
    'Perform exactly one UI Automation control action in a specific window. No mouse or keyboard injection; the app may open a visible window.',
    {
      hwnd: hwndSchema,
      selector: selectorSchema,
      action: z.enum(['invoke', 'select', 'toggle-on', 'toggle-off', 'expand', 'collapse']),
    },
    ({ hwnd, selector, action }) => runBackgroundAction(hwnd, ['invoke', selector, ...windowArgs(hwnd), '--action', action]));

  register(server, 'desktop_wait_for',
    'Wait for one control to appear, disappear, or reach a value; does not change focus.',
    {
      hwnd: hwndSchema,
      selector: selectorSchema,
      value: z.string().max(20_000).optional(),
      gone: z.boolean().optional(),
      timeoutMs: z.number().int().min(100).max(10_000).optional(),
    },
    ({ hwnd, selector, value, gone, timeoutMs }) => runUi([
      'wait-for', selector, ...windowArgs(hwnd),
      ...(value !== undefined ? ['--value', value] : []),
      ...(gone ? ['--gone'] : []),
      '--timeout', String(timeoutMs ?? 5000),
    ]));

  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const server = createDesktopServer();
  await server.connect(new StdioServerTransport());
}
