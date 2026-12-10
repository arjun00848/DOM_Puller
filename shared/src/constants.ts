export const PROTOCOL_VERSION = "1.0.0";
export const SERVER_NAME = "browser-context-bridge";
export const SERVER_VERSION = "1.0.0";
export const EXTENSION_CLIENT_ID = "chrome-extension";

export const DEFAULT_WS_HOST = "127.0.0.1";
export const DEFAULT_WS_PORT = 8765;
export const DEFAULT_WS_URL = `ws://${DEFAULT_WS_HOST}:${DEFAULT_WS_PORT}`;

/** Hard cap on a single WebSocket frame (both directions). */
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const MIN_REQUEST_TIMEOUT_MS = 1_000;
export const MAX_REQUEST_TIMEOUT_MS = 120_000;

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const HEARTBEAT_TIMEOUT_MS = 40_000;
export const REGISTRATION_TIMEOUT_MS = 8_000;

export const RECONNECT_MIN_MS = 500;
export const RECONNECT_MAX_MS = 15_000;

export const DEFAULT_CACHE_TTL_MS = 4_000;
export const DEFAULT_DEBOUNCE_MS = 400;

export const MAX_ELEMENTS_DEFAULT = 2_000;
export const MAX_TEXT_LENGTH_DEFAULT = 8_000;
export const MAX_SELECTOR_LENGTH = 300;
export const MAX_DOM_PATH_DEPTH = 12;

/** Read-only actions: inspect the rendered page without mutating browser state. */
export const READ_ONLY_ACTIONS = [
  "GET_ACTIVE_TAB",
  "LIST_TABS",
  "GET_TAB_METADATA",
  "EXTRACT_PAGE_CONTENT",
  "EXTRACT_DOM_SNAPSHOT",
  "EXTRACT_HEADINGS",
  "EXTRACT_LINKS",
  "EXTRACT_TABLES",
  "EXTRACT_IMAGES",
  "EXTRACT_METADATA",
  "SEARCH_PAGE",
  "GET_SELECTED_TEXT",
  "GET_ACCESSIBILITY_TREE",
  "REFRESH_PAGE_SNAPSHOT",
] as const;

/**
 * Write actions: interact with the rendered page (click, type, key press, scroll).
 * These mutate page/browser state and are gated behind BRIDGE_ALLOW_WRITE on the
 * server. They are never enabled implicitly.
 */
export const WRITE_ACTIONS = [
  "CLICK_ELEMENT",
  "TYPE_TEXT",
  "PRESS_KEY",
  "SCROLL_PAGE",
] as const;

/** All actions the bridge can execute. Anything not in this list is rejected. */
export const ACTIONS = [...READ_ONLY_ACTIONS, ...WRITE_ACTIONS] as const;

export type ReadOnlyActionName = (typeof READ_ONLY_ACTIONS)[number];
export type WriteActionName = (typeof WRITE_ACTIONS)[number];
export type ActionName = (typeof ACTIONS)[number];

/** Fast membership test for write actions. */
export const WRITE_ACTIONS_SET: ReadonlySet<string> = new Set<string>(WRITE_ACTIONS);

/** Actions handled inside the background service worker (chrome.* APIs). */
export const BACKGROUND_ACTIONS: ReadonlySet<ActionName> = new Set<ActionName>([
  "GET_ACTIVE_TAB",
  "LIST_TABS",
]);

/** Internal content-script health check (not part of the public protocol). */
export const PING_CONTENT_ACTION = "__PING_CONTENT__";

export const ERROR_CODES = [
  "EXTENSION_NOT_CONNECTED",
  "TAB_NOT_FOUND",
  "NO_ACTIVE_TAB",
  "INVALID_REQUEST",
  "INVALID_TAB_ID",
  "UNSUPPORTED_PAGE",
  "RESTRICTED_URL",
  "CONTENT_SCRIPT_UNAVAILABLE",
  "EXTRACTION_TIMEOUT",
  "EXTRACTION_FAILED",
  "EMPTY_PAGE_CONTENT",
  "ELEMENT_NOT_FOUND",
  "ELEMENT_AMBIGUOUS",
  "ELEMENT_NOT_INTERACTABLE",
  "ACTION_FAILED",
  "WRITE_DISABLED",
  "UNAUTHORIZED",
  "MESSAGE_TOO_LARGE",
  "DUPLICATE_REQUEST",
  "NOT_ENABLED",
  "VALIDATION_ERROR",
  "INTERNAL_ERROR",
] as const;

export type ErrorCodeName = (typeof ERROR_CODES)[number];

export const EVENTS = [
  "TAB_ACTIVATED",
  "TAB_UPDATED",
  "TAB_REMOVED",
  "WINDOW_FOCUSED",
  "NAVIGATION",
  "CONNECTED",
] as const;

export type EventName = (typeof EVENTS)[number];
