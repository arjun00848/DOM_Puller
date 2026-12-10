# Architecture

Browser Context Bridge is a three-process system: an MCP client, a local Node.js server, and a Chrome extension. This document describes component responsibilities, the wire protocol, the extraction model, the opt-in write model, and the safety/failure-handling decisions.

## Component overview

```
┌────────────────────┐        stdio (JSON-RPC / MCP)        ┌──────────────────────────┐
│  MCP client        │ ◄──────────────────────────────────► │  Local MCP server        │
│  (OpenCode, etc.)  │                                      │  - MCP tools             │
└────────────────────┘                                      │  - request router        │
                                                            │  - connection manager    │
                                                            │  - auth / validation     │
                                                            └───────────┬──────────────┘
                                                                        │ WebSocket
                                                                        │ ws://127.0.0.1:8765
                                                                        │ token + origin
                                                            ┌───────────▼──────────────┐
                                                            │  Chrome extension        │
                                                            │  - service worker        │
                                                            │    (socket, tabs, route) │
                                                            │  - content script        │
                                                            │    (DOM extraction)      │
                                                            │  - popup (settings)      │
                                                            └───────────┬──────────────┘
                                                                        │ chrome.scripting / messaging
                                                            ┌───────────▼──────────────┐
                                                            │  Rendered tab DOM        │
                                                            │  (- open shadow roots)   │
                                                            │  (- same-origin iframes) │
                                                            └──────────────────────────┘
```

The MCP client starts the server as a child process and speaks MCP over stdin/stdout. The server keeps stdout exclusively for MCP frames; all logs and the pairing token are written to stderr. The extension connects outbound to the server, so the server never dials the browser and the extension needs no inbound listener.

### Shared package (`shared/`)

`@bridge/shared` is the single source of truth for:

- `constants.ts` — actions, error codes, event names, protocol version, size/time limits.
- `schemas.ts` — zod schemas for every wire message and action payload, plus `parseClientMessage`, `parseServerMessage`, `parseActionPayload`, and `withinSizeLimit`.
- `types.ts` — extraction result types (`PageContent`, `DomSnapshot`, `PageMetadata`, `AccessibilityTree`, tab info, etc.).

Both the server and extension compile against it, so protocol drift becomes a type or validation error rather than a runtime surprise.

### Server (`server/src`)

| Module | Responsibility |
| --- | --- |
| `index.ts` | Loads config, starts the WebSocket server, creates the MCP server over stdio, prints the token, handles shutdown. |
| `config.ts` | Environment parsing, loopback enforcement, token generation/loading from `~/.browser-context-bridge/token`. |
| `security/authentication.ts` | Constant-time token verification over SHA-256 digests. |
| `security/permissions.ts` | Origin policy (`chrome-extension://*` plus allowlist; optional missing-origin) and the action capability policy (`assertActionAllowed`, write gating). |
| `security/validation.ts` | Message shape/size/action-payload validation. |
| `websocket/websocket-server.ts` | `ws` server, registration handshake, heartbeat, connection lifecycle, recent events. |
| `websocket/connection-manager.ts` | Active extension connection, pending request correlation, timeouts, disconnect cleanup. |
| `websocket/request-router.ts` | Builds `REQUEST` envelopes, enforces the action capability policy, gates write actions on `allowWrite`, logs write actions, enforces per-request timeout, returns typed results. |
| `mcp/server.ts` | Registers the MCP tools and their zod input shapes. |
| `mcp/tools/*` | Tool handlers that validate targets, call the router, and shape success/error envelopes. `interaction-tools.ts` adds click/type/key/scroll and optional post-action snapshots. |

The server is the only component that knows both protocols. It maps MCP tool calls onto browser actions and maps browser responses/errors back into MCP results.

### Extension (`extension/src`)

| Module | Responsibility |
| --- | --- |
| `background/service-worker.ts` | MV3 lifecycle, startup wiring, alarms keepalive, popup messages, tab/window events. |
| `background/websocket-client.ts` | Outbound socket, reconnect with backoff, heartbeat, registration, request dedupe, response sending. |
| `background/tab-manager.ts` | Active/list/get tabs, restricted-URL classification, on-demand content-script injection, tab messaging. |
| `background/message-router.ts` | Routes a browser action either to background tab APIs or to the content script; injects `tabId` into results. |
| `content/content-script.ts` | Validates requests, enforces TTL cache/page version, dispatches to extractors, returns responses. |
| `content/dom-extractor.ts` | Page content, DOM snapshot, headings/links/tables/images, search, selected text, page info. |
| `content/dom-utils.ts` | Visibility, text normalization, element collection (light DOM + open shadow roots + same-origin iframes), selectors/paths, accessible names. |
| `content/metadata-extractor.ts` | Meta tags, Open Graph, Twitter cards, canonical/favicon, JSON-LD. |
| `content/accessibility-extractor.ts` | Simplified semantic tree with roles, names, levels, states. |
| `content/interaction.ts` | Locates targets by text/accessible name and/or selector, then clicks, types, presses keys, and scrolls; returns normalized interaction results. |
| `content/mutation-observer.ts` | Debounced document mutation tracker that bumps a page version. |
| `content/cache.ts` | Small TTL cache keyed by options + page version. |
| `shared/settings.ts` | `chrome.storage.local` settings/status, server URL normalization. |
| `popup/*` | Settings UI: enable toggle, server URL, token, save/reconnect, live status. |

The background service worker is the only component with `chrome.*` browser APIs; the content script is the only component that walks the page DOM.

## Protocol

WebSocket messages are JSON objects validated by zod. Four categories exist: registration, request/response, events, and heartbeat.

### Registration

The extension sends first:

```json
{
  "type": "REGISTER",
  "clientId": "chrome-extension",
  "version": "1.0.0",
  "protocolVersion": "1.0.0",
  "token": "<pairing token>"
}
```

The server validates origin, token, message shape, and connection limits, then replies:

```json
{
  "type": "REGISTER_ACK",
  "success": true,
  "sessionId": "...",
  "serverVersion": "1.0.0",
  "protocolVersion": "1.0.0"
}
```

A failed registration returns `success: false` with an error detail and closes the socket (policy violations use close code `1008`). Only one connection per `clientId` is kept; a newer registration replaces the older one.

### Request / response

Server to extension:

```json
{
  "type": "REQUEST",
  "requestId": "uuid",
  "action": "EXTRACT_PAGE_CONTENT",
  "payload": { "tabId": 123, "options": { "includeHidden": false } },
  "timeoutMs": 15000
}
```

Extension to server:

```json
{
  "type": "RESPONSE",
  "requestId": "uuid",
  "success": true,
  "data": { "...": "..." },
  "durationMs": 12,
  "cached": false
}
```

On failure, `success` is `false` and `error` carries `{ code, message, details? }`. `requestId` correlation lets many requests be in flight concurrently; the connection manager rejects late/duplicate responses and expires unanswered requests.

### Events and heartbeat

The extension emits `EVENT` messages (`TAB_ACTIVATED`, `TAB_UPDATED`, `TAB_REMOVED`, `WINDOW_FOCUSED`, `NAVIGATION`, `CONNECTED`) with a timestamp and optional data. The server keeps a small recent-events ring buffer surfaced by `browser.get_connection_status`.

The server sends periodic WebSocket pings; the extension answers and also sends application-level `PING`/`PONG`. Missing heartbeats terminate the connection so stale sockets do not accumulate.

## Request lifecycle

1. MCP client calls a tool, e.g. `browser.get_page_content({ tabId: 42 })`.
2. The tool handler validates arguments against its zod shape.
3. If `tabId` is omitted, the handler calls `GET_ACTIVE_TAB` to resolve and report the target tab.
4. The request router checks the action against the capability policy (write actions require `allowWrite`, otherwise `WRITE_DISABLED`), then creates a `REQUEST` with a fresh `requestId` and writes it to the current extension connection.
5. The extension's service worker receives it, deduplicates by `requestId`, and dispatches by action.
   - Tab-level actions (`GET_ACTIVE_TAB`, `LIST_TABS`, `GET_TAB_METADATA`) are answered by the background.
   - Content actions resolve the tab, reject restricted URLs, ensure the content script is present (injecting it if needed), and forward the payload.
6. The content script validates options, checks the cache against the current page version, runs the relevant extractor (or the interaction engine for write actions), and returns normalized data.
7. The extension sends a `RESPONSE`; the connection manager resolves the pending promise; the tool wraps the result in the MCP envelope.
8. The MCP server returns `content` (pretty JSON text) and `structuredContent`; failures also set `isError: true`.

## Extraction model

Extraction is deterministic and bounded:

- **Element collection** walks the light DOM, then each element's open `shadowRoot`, and descends into same-origin iframes. A scan budget (`maxElements`, `maxDepth`) prevents pathological pages from hanging the tab.
- **Visibility** uses tag/attribute/style checks (`hidden`, `aria-hidden`, `display:none`, `visibility:hidden`, zero-opacity, etc.) rather than layout measurement. This works in jsdom for tests and avoids forcing synchronous reflow.
- **Text** is whitespace-normalized and truncated per field (`maxTextLength`).
- **Selectors** prefer stable ids, then a short CSS path; a full DOM path is included for debugging.
- **Collections** are capped independently (headings, paragraphs, links, images, tables, lists, forms, buttons, breadcrumbs).
- **Forms** expose labels, types, required/disabled state, and a `sensitive` flag for password-like fields. Input values are never read into the result.
- **Metadata** covers standard meta tags, Open Graph, Twitter cards, canonical/favicon, language, and JSON-LD blocks.
- **Search** walks visible text nodes and returns snippets with selectors/paths; ancestors are skipped when a child already matches to avoid duplicate hits.
- **Accessibility** produces a simplified tree with role, name, heading level, states, and selector, bounded by `maxDepth`/`maxNodes`.

Caching: each extraction is keyed by resolved options plus the page version from the `MutationObserver`. Entries expire after a short TTL (4s). Dynamic pages bump the version on DOM changes, so reads naturally refresh; `REFRESH_PAGE_SNAPSHOT` bypasses the cache entirely.

## Write model (opt-in)

Write actions are the same request/response pipeline with an extra capability gate:

- **Gate**: the server starts in `read-only` mode unless `BRIDGE_ALLOW_WRITE=true`. `RequestRouter` calls `assertActionAllowed(action, allowWrite)` before dispatch; write actions fail fast with `WRITE_DISABLED` and never reach the extension. Unknown actions are rejected with `INVALID_REQUEST` in both modes.
- **Actions**: `CLICK_ELEMENT`, `TYPE_TEXT`, `PRESS_KEY`, `SCROLL_PAGE`. Each carries a `TargetLocator` (`selector`, `text`, `exact`, `role`, `tag`, `index`, `includeHidden`) plus action-specific fields.
- **Targeting**: `findTarget` matches by selector and/or visible text / accessible name, scores candidates (interactive + exact match + shorter text + deeper node), applies `index`, and returns `ELEMENT_NOT_FOUND` / `ELEMENT_AMBIGUOUS` / `ELEMENT_NOT_INTERACTABLE` / `VALIDATION_ERROR` with context.
- **Execution**: clicks dispatch pointer/mouse events (native `.click()` for a left single click, `contextmenu` for right, `auxclick` for middle); typing sets values through the native setter (or `execCommand` for contenteditable) and fires `input`/`change`; key presses build `key`/`code`/`keyCode`/`modifiers` and target the element or focused element; scrolling uses `scrollIntoView`/`scrollTo`/`scrollBy`. Clicking/typing/pressing invalidates the page cache.
- **Post-action data**: the MCP tools accept `snapshot` (default false); when set they issue a `REFRESH_PAGE_SNAPSHOT` and merge it into the result under `snapshot`.
- **Logging**: the router logs `Write action requested` / `Write action completed` with the action, tab, target summary, success, duration, and error code. Typed text is never logged.

## Concurrency and failure handling

- **Concurrent reads**: many MCP tool calls can be pending at once; correlation is by `requestId`, and the extension deduplicates repeated ids within a window.
- **Timeouts**: the router applies a per-request timeout (default 15s, configurable) and fails the tool with `EXTRACTION_TIMEOUT` rather than hanging the agent.
- **Reconnects**: the extension reconnects with exponential backoff and re-registers; the server cleans up pending requests for a dropped connection so callers fail fast with `EXTENSION_NOT_CONNECTED`.
- **Auth failures**: invalid token/origin closes the socket; the extension marks auth failure and surfaces it in the popup instead of retrying in a tight loop.
- **Restricted pages**: `chrome://`, the Web Store, and similar URLs are classified before dispatch and return `RESTRICTED_URL`; failed injection returns `CONTENT_SCRIPT_UNAVAILABLE`.
- **Empty pages**: tools that return content throw `EMPTY_PAGE_CONTENT` when the page has no readable text or collection entries, so the agent gets an explicit signal.
- **Shutdown**: MCP stdin close and SIGINT/SIGTERM close the MCP server, stop the WebSocket server, clear pending requests, and exit.

## Security decisions

- Loopback-only binding (`127.0.0.1`/`localhost`); non-loopback hosts are rejected at startup.
- Pairing token generated from 32 random bytes (base64url), stored with restrictive permissions, and compared in constant time over SHA-256 digests.
- Origin policy restricts to `chrome-extension://` origins (or an explicit allowlist). Missing `Origin` is permitted by default because the token is the primary control; set `BRIDGE_ALLOW_MISSING_ORIGIN=false` to require it.
- Strict schema validation and message-size limits on every frame; unknown fields are rejected.
- Minimal surface by default: no action allows navigation, script evaluation, downloads, or storage access. Only the four write actions (click, type, press key, scroll) can mutate the page, and only when the server is started with `BRIDGE_ALLOW_WRITE=true`.
- Write gating is server-side only: the extension has no separate write toggle, so a read-only server cannot emit a write action. Write actions use synthetic events and cannot bypass page/browser event gating.
- Sensitive-data guard: form values are never extracted; passwords are only flagged, and results are truncated.
- The extension requests only `tabs`, `storage`, `scripting`, and `alarms`, with host access to `http`, `https`, and `file` pages so it can extract content the user is already viewing.
- Logs go to stderr and include metadata, not page content by default.

## Testing strategy

- **Shared/server unit tests** (`server/test/unit`): schema parsing, token/origin security, connection lifecycle, request correlation/timeouts, tool envelopes.
- **Server integration tests** (`server/test/integration/ws-bridge.test.ts`): real WebSocket registration, auth rejection, request/response, disconnect/reconnect, events.
- **Write gating** (`server/test/unit/write-actions.test.ts`): a read-only router rejects write actions with `WRITE_DISABLED`; an enabled router routes them; unknown actions still fail with `INVALID_REQUEST`.
- **End-to-end test** (`server/test/integration/e2e.test.ts`): spawns the compiled entry over stdio via the official MCP SDK client, connects a simulated extension over WebSocket, and exercises `browser.get_active_tab` and `browser.get_page_content`, including concurrent calls; it also asserts the write tools are registered and return `WRITE_DISABLED` when write mode is off.
- **Extension tests** (`extension/test`): jsdom DOM extraction (headings, hidden elements, links, tables, forms value-safety, metadata, shadow DOM), search/selection, accessibility tree, message routing (tab resolution, restricted URLs, refresh mapping), server URL validation, and the interaction engine (target finding, click, type, key press, scroll).

Run all suites with `npm test`.

## Extension points

- Add a browser action: extend `ActionSchema` and `types.ts` in `shared`, handle it in `content-script.ts` (or `message-router.ts` for tab-level actions), then expose it as an MCP tool in `mcp/server.ts` plus a handler in `mcp/tools`.
- Add an MCP tool: register it in `mcp/server.ts` with a zod input shape and use `runTool` + `resolveTarget` for consistent envelopes.
- Additional clients: any MCP-capable client can launch `node server/dist/index.js`; non-MCP integrations can speak the WebSocket protocol directly with a valid token.
