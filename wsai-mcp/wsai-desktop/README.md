# WSAI Desktop

WSAI Desktop adds quiet Windows application controls to local stdio MCP clients. It uses Microsoft's `winapp ui` UI Automation commands. The tools do not inject mouse or keyboard input and do not deliberately activate a window. An application can still open a dialog or bring itself forward in response to an invoked control, so use a separate Windows Sandbox when strict visual isolation is required.

## Install for Codex on Windows

From the root of [OpenAI-UNSLOP](https://github.com/wsai-gh/OpenAI-UNSLOP), change to `wsai-mcp/wsai-desktop` and run the following command.

```powershell
npm run setup:codex:windows
```

The script installs Microsoft WinApp CLI through WinGet if needed, installs pinned Node dependencies, runs checks and tests, and registers `wsai-desktop` in Codex. Open a fresh Codex chat to load the tools. Use Windows with Node.js 22 or newer and the Codex CLI on PATH. WinGet is needed if WinApp CLI is missing. Windows may request elevation when installing WinApp CLI. No extension, local server, token, or account pairing is needed.

For another stdio MCP client, run `npm ci` and register `node <absolute-path>/mcp/index.js` as a local MCP server. `winapp` must be on `PATH` (or set `WSAI_WINAPP_PATH` to its executable path).

## Tools

All data comes from the local Windows UI Automation tree. A window handle (`hwnd`) comes from `desktop_list_windows` and scopes subsequent calls to one exact window. Discover a fresh selector with `desktop_inspect` or `desktop_search` before acting; semantic slugs can change when the UI changes.

| Tool | Input | Result / local effect |
| --- | --- | --- |
| `desktop_list_windows` | Optional app name | Visible window titles, processes and HWNDs; read only |
| `desktop_inspect` | HWND, optional depth and interactive flag | Accessibility tree; read only |
| `desktop_search` | HWND and query | Matching controls and selectors; read only |
| `desktop_get_value` | HWND and selector | Control value; read only |
| `desktop_set_value` | HWND, selector and value | Changes a supported editable control through UI Automation |
| `desktop_invoke` | HWND, selector and exact action | Invokes, selects, toggles or expands a supported control |
| `desktop_wait_for` | HWND, selector and optional value/gone/timeout | Waits for a control state; read only |

`desktop_invoke` requires an explicit action. It does not try another control or another action when the requested UI Automation pattern is unsupported. `desktop_set_value` and `desktop_invoke` refuse a window that is currently in the foreground. This is a best-effort check immediately before acting; an application can still open a dialog or bring itself forward afterward. Errors are returned as MCP tool errors. The tool does not expose `click`, `send-keys`, `focus`, mouse wheel, screenshot or screen recording. These commands can use the foreground desktop or visibly change focus. Some custom controls and rich editors cannot be driven through quiet UI Automation and will fail clearly.

No UI content is sent to WSAI. The server launches the locally installed `winapp` process and returns its JSON output to the MCP client; WinApp CLI telemetry is disabled for this process. Access to this MCP server is therefore equivalent to local application UI access and should be granted only to a trusted client.

## Verify

```powershell
npm run check
npm test
npm run test:live
codex mcp get wsai-desktop --json
```

`npm test` uses a simulated WinApp process and does not interact with the desktop. `npm run test:live` builds a small WinForms fixture, starts it outside the visible screen without activating it, exercises the real MCP and UI Automation path, checks the resulting value and verifies that the fixture did not take focus. The live test needs the .NET 10 SDK and WinApp CLI; it is optional so environment-dependent UI tests do not slow the normal feedback loop.

Microsoft reference: [WinApp CLI installation](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/) and [UI Automation behavior](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/ui-automation).
