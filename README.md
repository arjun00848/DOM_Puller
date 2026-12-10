# Browser Context Bridge

A local bridge that lets an AI agent (through the Model Context Protocol) inspect the Chrome tabs you already have open and — when write mode is explicitly enabled — click, type, and scroll in them. It consists of two parts:

- A **Manifest V3 Chrome extension** that extracts normalized, structured content from the rendered DOM.
- A **local Node.js MCP server** that exposes the browser as MCP tools over stdio and talks to the extension over a loopback WebSocket.

The agent never gets raw HTML, passwords, or form values. Everything stays on your machine: the WebSocket binds to `127.0.0.1`, requests are authenticated with a pairing token, and the MCP transport is stdio.

```
MCP client (OpenCode, Claude Desktop, ...)
        │ stdio (JSON-RPC)
        ▼
Local MCP server  ── ws://127.0.0.1:8765 ──►  Chrome extension  ──►  Rendered tab DOM
```

## Features

- Explicit MCP tools for page content, DOM snapshots, headings, links, tables, images, metadata, text search, selected text, and a simplified accessibility tree.
- Normalized output (not raw HTML) that is cheap for an LLM to consume.
- Rendered-page accuracy: walks the live DOM, open shadow roots, and same-origin iframes.
- Short-lived cache with a `MutationObserver` page-version check; `browser.refresh_page_snapshot` forces a fresh read.
- Read-only by default: content extraction exposes no click, type, navigate, script, or storage APIs.
- Opt-in write actions: `browser.click`, `browser.type_text`, `browser.press_key`, and `browser.scroll` work only when the server is started with `BRIDGE_ALLOW_WRITE=true`.
- Elements are located by visible text / accessible name and/or a CSS selector, so the agent can say "click Send" without brittle selectors.
- Sensitive-data guard: form fields report labels/sensitivity only, never values. Write-action logs record the target locator, not typed text.
- Token pairing, origin checks, constant-time token comparison, message-size limits, request timeouts, heartbeats, and reconnect with backoff.

## Requirements

- Node.js **20+** (developed on Node 24) and npm.
- Google Chrome (or another Chromium browser that supports MV3 extensions).
- An MCP client that can launch a stdio server.

## Quick start

```powershell
# 1. Install and build everything
npm install
npm run build

# 2. Start the bridge (prints the pairing token)
npm start
```

The server logs to **stderr** and keeps **stdout** clean for MCP. At startup it prints a pairing token; if none exists it creates `~/.browser-context-bridge/token` (mode `0600`).

```powershell
# 3. Load the extension
#    chrome://extensions -> enable Developer mode -> Load unpacked -> select:
#    <repo>\extension\dist
```

Open the extension popup, keep the default server URL (`ws://127.0.0.1:8765`), paste the token, and click **Save**. The status pill should read `connected`.

```powershell
# 4. Verify the whole path end-to-end (no real browser needed)
npm test
```

`server/test/integration/e2e.test.ts` spawns the real server over stdio, connects a simulated extension over WebSocket, and calls MCP tools through the official SDK client.

## Connect an MCP client

Build first (`npm run build`), then point the client at the compiled server. The server is a normal stdio MCP process; the MCP client launches it.

### OpenCode

Add to your project `opencode.json` (or global `~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "browser-context-bridge": {
      "type": "local",
      "command": ["node", "server/dist/index.js"],
      "enabled": true
    }
  }
}
```

Run OpenCode from the repository root so the relative path resolves. Use an absolute path if you prefer (`["node", "H:/Arjun/Experiments/whatsapp_extractor/server/dist/index.js"]`). Optional environment values go in `"environment": { "LOG_LEVEL": "warn" }`.

### Claude Desktop / generic stdio client

```json
{
  "mcpServers": {
    "browser-context-bridge": {
      "command": "node",
      "args": ["H:/Arjun/Experiments/whatsapp_extractor/server/dist/index.js"],
      "env": { "BRIDGE_PORT": "8765" }
    }
  }
}
```

Each client process gets its own bridge server, but the extension connects to the single process listening on the configured port. Run only one bridge per port at a time.

## MCP tools

All tools return a JSON envelope and set `isError` on failure:

```json
{
  "success": true,
  "tool": "browser.get_page_content",
  "timestamp": "2026-01-01T00:00:00.000Z",
  "tab": { "...": "..." },
  "data": { "...": "..." },
  "requestId": "...",
  "meta": { "durationMs": 12, "cached": false }
}
```

Errors look like:

```json
{
  "success": false,
  "tool": "browser.get_page_content",
  "timestamp": "...",
  "error": { "code": "RESTRICTED_URL", "message": "..." }
}
```

| Tool | Arguments | Returns |
| --- | --- | --- |
| `browser.get_active_tab` | none | Active tab info plus `page` state and content-script availability. |
| `browser.list_tabs` | none | All accessible tabs with `restricted` flags. |
| `browser.get_page_content` | `tabId?`, `options?` | Normalized content collections and metadata. |
| `browser.get_dom_snapshot` | `tabId?`, `options?` | Tab/URL/title, viewport, page version, content. Cached briefly. |
| `browser.refresh_page_snapshot` | `tabId?`, `options?` | Same as snapshot, always fresh. |
| `browser.extract_headings` | `tabId?`, `options?` | H1-H6 with level, text, id, selector, path. |
| `browser.extract_links` | `tabId?`, `options?` | Text, absolute href, rel, target, external flag. |
| `browser.extract_tables` | `tabId?`, `options?` | Captions, headers, rows. |
| `browser.extract_images` | `tabId?`, `options?` | URL, alt, dimensions, loading. |
| `browser.extract_metadata` | `tabId?`, `options?` | Description, keywords, canonical, favicon, OG, Twitter, JSON-LD. |
| `browser.search_page` | `tabId?`, `query`, `caseSensitive?`, `maxResults?`, `options?` | Matches with snippets, selectors, DOM paths. |
| `browser.get_selected_text` | `tabId?` | Current selection text and context. |
| `browser.get_accessibility_tree` | `tabId?`, `maxDepth?`, `maxNodes?` | Simplified semantic tree. |
| `browser.get_connection_status` | none | Extension connection, versions, pending count, recent events. |
| `browser.click` | `tabId?`, `selector?`, `text?`, `exact?`, `role?`, `tag?`, `index?`, `button?`, `clickCount?`, `snapshot?`, `options?` | Click a button, link, menu item, or message; returns the matched element (and a fresh snapshot if `snapshot` is true). |
| `browser.type_text` | `tabId?`, `selector?`, `text` (locator) + `text` (value), `clear?`, `submit?`, `snapshot?`, `options?` | Type into an input, textarea, or contenteditable region; optionally press Enter to submit. |
| `browser.press_key` | `tabId?`, `selector?`/`text?` (optional), `key`, `modifiers?`, `snapshot?`, `options?` | Dispatch a key (Enter, Escape, Tab, ArrowDown, …) to an element or the focused element. |
| `browser.scroll` | `tabId?`, `selector?`/`text?` (optional), `direction?`, `amount?`, `to?`, `behavior?`, `snapshot?`, `options?` | Scroll by a direction/amount, to the top/bottom, or bring an element into view. |

If `tabId` is omitted, the server first resolves the active tab with `GET_ACTIVE_TAB` and reports it in the envelope.

Write tools (`browser.click`, `browser.type_text`, `browser.press_key`, `browser.scroll`) require `BRIDGE_ALLOW_WRITE=true`; otherwise they fail fast with `WRITE_DISABLED`. Every write action is logged to stderr with the action name and target locator (typed text is never logged). Elements are located by visible text / accessible name and/or a CSS selector (`exact`, `role`, `tag`, and `index` refine the match).

### Extraction options

| Option | Default | Meaning |
| --- | --- | --- |
| `includeHidden` | `false` | Include visually hidden elements. |
| `includeNavigation` | `true` | Include `nav` elements. |
| `includeFooter` | `false` | Include `footer` elements. |
| `includeImages` | `true` | Collect images. |
| `includeLinks` | `true` | Collect links. |
| `includeForms` | `true` | Collect form labels (never values). |
| `maxTextLength` | `4000` per field | Truncate long text. |
| `maxElements` | `2000` per collection | Hard cap per collection. |
| `mainContentOnly` | `false` | Restrict to the detected main region. |
| `maxDepth` | `60` | Traversal depth for snapshots/accessibility. |

## Configuration

Environment variables for the server:

| Variable | Default | Description |
| --- | --- | --- |
| `BRIDGE_HOST` | `127.0.0.1` | Must be `127.0.0.1` or `localhost`. |
| `BRIDGE_PORT` | `8765` | Loopback WebSocket port. |
| `BRIDGE_TOKEN` | generated | Pairing token (min 16 chars). Overrides the token file. |
| `BRIDGE_TOKEN_FILE` | `~/.browser-context-bridge/token` | Where the generated token is stored. |
| `BRIDGE_ALLOWED_ORIGINS` | empty | Extra allowed `Origin` values, comma separated. |
| `BRIDGE_ALLOW_MISSING_ORIGIN` | `true` | Allow clients that omit `Origin`. Token is still required. |
| `BRIDGE_MAX_MESSAGE_BYTES` | `8388608` | Max WebSocket message size. |
| `BRIDGE_REQUEST_TIMEOUT_MS` | `15000` | Per-request timeout. |
| `BRIDGE_HEARTBEAT_INTERVAL_MS` | `15000` | WebSocket ping interval. |
| `BRIDGE_MAX_CONNECTIONS` | `5` | Max concurrent extension connections. |
| `BRIDGE_ALLOW_WRITE` | `false` | Enable write actions (click, type, press key, scroll). Off by default. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |

Extension settings live in `chrome.storage.local` under `bridgeSettings` (enabled, server URL, token) and `bridgeStatus` (last connection state). The server URL is restricted to `ws://`/`wss://` on `127.0.0.1` or `localhost`.

## Development

```powershell
npm run build       # shared -> server -> extension
npm run typecheck   # all workspaces
npm test            # server + extension tests
npm run clean       # remove build output
npm run dev -w @bridge/server   # watch server (tsx)
```

Rebuild the extension after changes with `npm run build -w @bridge/extension`, then click **Reload** on `chrome://extensions`.

Project layout:

```
shared/     Protocol types, zod schemas, constants (@bridge/shared)
server/     MCP stdio server, WebSocket bridge, auth, tool handlers, tests
extension/  MV3 extension: content extraction, background socket, popup
scripts/    Workspace clean script
docs/       Architecture and protocol details
```

## Troubleshooting

- **Status stays `connecting`/`reconnecting`** — confirm `npm start` is running and the token in the popup matches the one printed by the server (or the token file). Check the popup's message and the server stderr log.
- **`EXTENSION_NOT_CONNECTED`** — the MCP server has no registered extension. Start the server, then open the popup and reconnect.
- **`RESTRICTED_URL` / `CONTENT_SCRIPT_UNAVAILABLE`** — Chrome blocks extensions on `chrome://`, the Web Store, and some internal pages. Open a normal `http(s)` page. The extension injects the content script on demand if the manifest declaration did not run.
- **`EMPTY_PAGE_CONTENT`** — the page rendered no readable content (blank/new tab or fully canvas-based UI). Try a different tab.
- **Port already in use** — stop the other instance or set `BRIDGE_PORT` on both the MCP server config and the extension popup.
- **Token rotated** — delete `~/.browser-context-bridge/token` only if you intend to rotate; restart the server and paste the new token into the popup.
- **No logs in the MCP client** — logs go to stderr; stdout is reserved for JSON-RPC. Run `node server/dist/index.js` manually to see startup output and the token.

## Security model

- The WebSocket listens on loopback only and refuses non-loopback binds.
- Origins must be `chrome-extension://<id>` (or explicitly allowlisted); missing `Origin` is allowed by default but still requires the token.
- Tokens are compared in constant time over SHA-256 digests; only one active connection per extension client id is accepted.
- Requests and responses are schema-validated and size-limited; per-request timeouts and heartbeats drop dead peers.
- The extraction engine only reads text, attributes, and structure. It does not read `input`/`textarea`/`select` values, cookies, `localStorage`, or network data.
- Write actions are disabled unless the server is started with `BRIDGE_ALLOW_WRITE=true`; the extension has no separate toggle, so the server is the single gate. Unknown actions are rejected even in write mode.
- Write actions dispatch synthetic DOM events (`pointer`/`mouse`/`key`/`input`) and the native activation for left clicks. They do not move the OS cursor and cannot bypass browser or page-level event gating.
- Write actions are logged (action + target locator, never typed text). When the server runs read-only, no write action can leave it.

## Limitations

- Only rendered content is visible; cross-origin iframes and closed shadow roots are not traversed.
- Pages that render everything to `<canvas>` or use heavily obfuscated markup yield little structured content.
- Accessibility output is a simplified approximation, not the full Chrome accessibility tree.
- Chrome may suspend the MV3 service worker; the extension uses an alarm and reconnects automatically, but there can be a short delay after long idle periods.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the protocol, component responsibilities, and failure-handling details.
