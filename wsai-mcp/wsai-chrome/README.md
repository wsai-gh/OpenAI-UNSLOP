# WSAI Chrome

Connect an existing Chrome profile to local agents through MCP. The package includes the browser extension, an authenticated loopback bridge, a local console and a stdio MCP adapter.

## Install and pair

Requires Node.js 22+ and Chrome 116+. On Windows, macOS or Linux:

```sh
cd OpenAI-UNSLOP/wsai-mcp/wsai-chrome
npm ci
npm start
```

For **Codex on Windows**, this single command installs dependencies and registers the MCP server. Run it from the repository root instead of the commands above:

```powershell
npm --prefix wsai-mcp/wsai-chrome run setup:codex:windows
```

After startup, the first tab inventory can wait up to nine seconds for the paired extension to reconnect. The adapter never retries a submitted click or a form submission.

The Codex MCP adapter starts the local bridge when Codex connects and stops the bridge it started when that MCP process exits. For other clients, keep `npm start` running. In another terminal in `wsai-mcp/wsai-chrome`:

```sh
npm run token
```

1. Open `chrome://extensions`, enable Developer mode and choose **Load unpacked**.
2. Select this package's `extension/` folder.
3. Open the extension's **Options**. Expand **Pairing and port**, paste the token and save.
4. Open `http://127.0.0.1:17373/health`. `extensionConnected` should be true.

When using Codex, open a fresh Codex session before pairing so its MCP process starts the bridge. Chrome still requires you to load the unpacked extension and paste the local token in its Options.

The token is a local credential. It is generated on your machine and is never committed. The MCP process reads the same token file automatically. Do not paste it into project configuration files or issues.

## Connect your agent

Replace `/absolute/path/OpenAI-UNSLOP` with the clone's absolute path. Windows accepts forward-slash paths such as `C:/dev/OpenAI-UNSLOP`. If `node` is not on the client's PATH, use its absolute executable path.

### Claude Code

```sh
claude mcp add --transport stdio wsai-chrome -- node /absolute/path/OpenAI-UNSLOP/wsai-mcp/wsai-chrome/mcp/index.js
```

Use `/mcp` in Claude Code to inspect the connection. [Official Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).

### Codex

```sh
codex mcp add wsai-chrome -- node /absolute/path/OpenAI-UNSLOP/wsai-mcp/wsai-chrome/mcp/index.js
```

On Windows, `npm --prefix wsai-mcp/wsai-chrome run setup:codex:windows` performs dependency installation and registration and can be run again safely. It stops if `wsai-chrome` already points to a different MCP server.

Or add the contents of [examples/codex.toml](examples/codex.toml) to your existing Codex config. Do not replace the whole file. [Official Codex MCP documentation](https://developers.openai.com/codex/mcp).

### Cursor

Merge [examples/mcp.json](examples/mcp.json) into your project's `.cursor/mcp.json` or your user-level MCP configuration, replacing the absolute path. [Official Cursor MCP documentation](https://cursor.com/docs/mcp).

The same `command`/`args` JSON works for other local stdio MCP clients, including Claude Desktop where local MCP configuration is supported. Hosted clients that cannot launch local processes cannot use this stdio server directly. We do not expose the bridge publicly to work around that constraint.

## Tools

| Purpose | MCP tools |
| --- | --- |
| Tabs | `list_tabs`, `resolve_tab`, `activate_tab`, `new_tab`, `close_tab`, `parallel_navigate` |
| Navigation | `navigate`, `back`, `get_url`, `wait_navigation` |
| Read and inspect | `get_text`, `find`, `snapshot`, `observe`, `screenshot` |
| Interact | `click`, `type`, `press`, `scroll`, `wait`, `upload_file`, `eval` |
| Optional console | `console_settings`, `console_session`, `console_chat`, `console_go` |

Start with `list_tabs`, then `snapshot` for the desired tab. Use returned element references for interactions. References may become stale after navigation or DOM changes; take another snapshot in that case. Screenshots return an MCP image block plus file metadata by default; set `includeBase64: false` for metadata only. Chrome's internal pages, the Web Store and other restricted pages cannot be injected. The `eval` tool is subject to Chrome's execution-world and page CSP restrictions; use the structured tools when possible.

### Several Chrome profiles

Each profile must install and pair the extension. `list_tabs` returns each tab's `clientId`. Numeric tab IDs can collide across profiles. Ambiguous requests fail explicitly. Select one browser for an MCP connection with `WSAI_CLIENT_ID` in that client's environment, then restart the MCP process. IDs change when an extension reconnects; refresh the selection after reconnection.

The HTTP API also accepts `args.clientId` on individual tool calls. Calls to the same client/tab are serialized.

## Configuration and local data

| Variable | Default | Purpose |
| --- | --- | --- |
| `WSAI_PORT` | `17373` | Local bridge port; set the same port in extension Options and MCP environment |
| `WSAI_DATA_DIR` | `~/.wsai-chrome` | Token, provider settings and default screenshot directory; use the same directory for bridge and MCP |
| `WSAI_CLIENT_ID` | unset | Optional browser selection for one MCP client |

The bridge binds only to `127.0.0.1`. `GET /health` is a local status endpoint. Other programmatic API calls use `Authorization: Bearer <token>`. HTTP bodies and WebSocket frames are limited to 20 MiB. Tool waits are capped at 120 seconds. Screenshots are saved under the data directory unless a path is provided. File uploads can read files accessible to your OS user.

The optional console at `http://127.0.0.1:17373/` can use a provider you configure. Core MCP browser tools work without cloud keys. Keys are stored locally, not encrypted; protect the data directory. See [local data and permissions](PRIVACY.md).

## Troubleshooting

- **Disconnected:** open a Codex session or start the bridge with `npm start`, check the port and save the pairing token again in extension Options.
- **Unauthorized:** bridge and MCP must share the same `WSAI_DATA_DIR`. Old extensions must be paired after upgrading to 0.5.0.
- **Port in use:** stop the previous bridge, or set `WSAI_PORT` consistently. Do not terminate unrelated processes.
- **Ambiguous tab:** use `list_tabs` and select `WSAI_CLIENT_ID`.
- **Old content scripts:** reload the extension and the target page after an update.
- **No browser control:** the extension needs broad host access to automate tabs and capture visible-tab screenshots. These permissions are explained in [PRIVACY.md](PRIVACY.md). Chrome keeps file access disabled unless you explicitly enable it.

## Verify

```sh
npm run check
npm test
npm audit --omit=dev
```

The automated tests cover protocol registration, bridge authentication, hostile origins/hosts, bounded requests and profile routing. For a full run in an isolated headless browser, install Chromium with `npx playwright install chromium` and run `npm run test:browser`. This loads the extension in a new test profile, pairs it to a temporary bridge and verifies a local form and screenshot. It leaves your normal Chrome profile alone.
