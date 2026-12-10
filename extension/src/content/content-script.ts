import type {
  CommandResult,
  ExtractionOptions,
  PageContent,
  SearchResult,
  TargetLocator,
} from "@bridge/shared";
import {
  DEFAULT_CACHE_TTL_MS,
  PING_CONTENT_ACTION,
  type ActionName,
} from "@bridge/shared";
import { errorCodeOf } from "../shared/errors.js";
import { SnapshotCache } from "./cache.js";
import { PageMutationTracker } from "./mutation-observer.js";
import { clickElement, pressKey, scrollPage, typeText } from "./interaction.js";
import {
  extractAccessibilityTree,
} from "./accessibility-extractor.js";
import {
  extractPageContent,
  extractPageInfo,
  extractViewport,
  getSelectedText,
  resolveOptions,
  searchPage,
} from "./dom-extractor.js";
import { extractMetadata } from "./metadata-extractor.js";

const READY_TIMEOUT_MS = 4_000;

interface ContentRequest {
  __bridge: true;
  action: ActionName | typeof PING_CONTENT_ACTION;
  payload?: {
    options?: ExtractionOptions;
    forceRefresh?: boolean;
    query?: string;
    caseSensitive?: boolean;
    maxResults?: number;
    maxDepth?: number;
    maxNodes?: number;
    timeoutMs?: number;
    target?: TargetLocator;
    button?: "left" | "right" | "middle";
    clickCount?: number;
    text?: string;
    clear?: boolean;
    submit?: boolean;
    key?: string;
    modifiers?: string[];
    direction?: "up" | "down" | "left" | "right";
    amount?: number;
    to?: "top" | "bottom";
    behavior?: "auto" | "smooth";
  };
  requestId?: string;
}

const cache = new SnapshotCache<PageContent>(DEFAULT_CACHE_TTL_MS);
const tracker = new PageMutationTracker(() => {
  cache.invalidate();
});

function waitForReady(timeoutMs = READY_TIMEOUT_MS): Promise<void> {
  if (document.readyState !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      document.removeEventListener("DOMContentLoaded", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    document.addEventListener("DOMContentLoaded", finish, { once: true });
  });
}

let lastExtractionTimestamp: string | null = null;

interface ContentResult {
  content: PageContent;
  cached: boolean;
  durationMs: number;
  timestamp: string;
}

async function getContent(
  options: ExtractionOptions | undefined,
  forceRefresh: boolean,
): Promise<ContentResult> {
  await waitForReady();
  const resolved = resolveOptions(options);
  const key = JSON.stringify(resolved);
  const version = tracker.currentVersion;

  if (!forceRefresh) {
    const cached = cache.get(version, key);
    if (cached) {
      return {
        content: cached,
        cached: true,
        durationMs: 0,
        timestamp: lastExtractionTimestamp ?? new Date().toISOString(),
      };
    }
  }

  const started = performance.now();
  const content = extractPageContent(document, resolved, location.href);
  content.stats.durationMs = Math.round(performance.now() - started);
  const timestamp = new Date().toISOString();
  lastExtractionTimestamp = timestamp;
  cache.set(content, tracker.currentVersion, key);

  return {
    content,
    cached: false,
    durationMs: content.stats.durationMs,
    timestamp,
  };
}

function success<T>(data: T, durationMs = 0, cached?: boolean): CommandResult<T> {
  const result: CommandResult<T> = { success: true, data, durationMs };
  if (cached !== undefined) result.cached = cached;
  return result;
}

function failure(code: string, message: string, details?: unknown): CommandResult<never> {
  return { success: false, error: { code, message, ...(details !== undefined ? { details } : {}) } };
}

async function handleRequest(request: ContentRequest): Promise<CommandResult<unknown>> {
  const action = request.action;
  const payload = request.payload ?? {};
  const started = performance.now();

  if (action === PING_CONTENT_ACTION) {
    return success({
      alive: true,
      url: location.href,
      readyState: document.readyState,
      pageVersion: tracker.currentVersion,
    });
  }

  try {
    switch (action) {
      case "GET_TAB_METADATA": {
        const info = extractPageInfo(document, location.href, tracker.currentVersion, lastExtractionTimestamp);
        return success(info, Math.round(performance.now() - started));
      }
      case "EXTRACT_PAGE_CONTENT": {
        const result = await getContent(payload.options, payload.forceRefresh === true);
        return success(
          { ...result.content, stats: { ...result.content.stats, durationMs: result.durationMs } },
          result.durationMs,
          result.cached,
        );
      }
      case "EXTRACT_DOM_SNAPSHOT":
      case "REFRESH_PAGE_SNAPSHOT": {
        const force = action === "REFRESH_PAGE_SNAPSHOT" || payload.forceRefresh === true;
        const result = await getContent(payload.options, force);
        const snapshot = {
          url: location.href,
          title: document.title,
          timestamp: result.timestamp,
          pageVersion: tracker.currentVersion,
          viewport: extractViewport(document),
          content: result.content,
        };
        return success(snapshot, result.durationMs, result.cached);
      }
      case "EXTRACT_HEADINGS": {
        const result = await getContent(payload.options, payload.forceRefresh === true);
        return success(result.content.headings, result.durationMs, result.cached);
      }
      case "EXTRACT_LINKS": {
        const result = await getContent(payload.options, payload.forceRefresh === true);
        return success(result.content.links, result.durationMs, result.cached);
      }
      case "EXTRACT_TABLES": {
        const result = await getContent(payload.options, payload.forceRefresh === true);
        return success(result.content.tables, result.durationMs, result.cached);
      }
      case "EXTRACT_IMAGES": {
        const result = await getContent(payload.options, payload.forceRefresh === true);
        return success(result.content.images, result.durationMs, result.cached);
      }
      case "EXTRACT_METADATA": {
        const metadata = extractMetadata(document, location.href);
        return success(metadata, Math.round(performance.now() - started));
      }
      case "SEARCH_PAGE": {
        if (!payload.query || !payload.query.trim()) {
          return failure("INVALID_REQUEST", "SEARCH_PAGE requires a non-empty query");
        }
        const result: SearchResult = searchPage(document, payload.query, payload.options, {
          caseSensitive: payload.caseSensitive,
          maxResults: payload.maxResults,
        });
        return success(result, Math.round(performance.now() - started));
      }
      case "GET_SELECTED_TEXT": {
        return success(getSelectedText(document), Math.round(performance.now() - started));
      }
      case "GET_ACCESSIBILITY_TREE": {
        const tree = extractAccessibilityTree(document, {
          maxDepth: payload.maxDepth,
          maxNodes: payload.maxNodes,
        });
        return success(tree, Math.round(performance.now() - started));
      }
      case "CLICK_ELEMENT": {
        if (!payload.target) {
          return failure("VALIDATION_ERROR", "CLICK_ELEMENT requires a target");
        }
        const result = clickElement(document, payload.target, {
          button: payload.button,
          clickCount: payload.clickCount,
        });
        cache.invalidate();
        return success(result, Math.round(performance.now() - started));
      }
      case "TYPE_TEXT": {
        if (!payload.target) {
          return failure("VALIDATION_ERROR", "TYPE_TEXT requires a target");
        }
        if (typeof payload.text !== "string") {
          return failure("VALIDATION_ERROR", "TYPE_TEXT requires text");
        }
        const result = typeText(document, payload.target, payload.text, {
          clear: payload.clear,
          submit: payload.submit,
        });
        cache.invalidate();
        return success(result, Math.round(performance.now() - started));
      }
      case "PRESS_KEY": {
        if (!payload.key) {
          return failure("VALIDATION_ERROR", "PRESS_KEY requires a key");
        }
        const result = pressKey(document, payload.target, payload.key, payload.modifiers ?? []);
        cache.invalidate();
        return success(result, Math.round(performance.now() - started));
      }
      case "SCROLL_PAGE": {
        const result = scrollPage(document, payload.target, {
          direction: payload.direction,
          amount: payload.amount,
          to: payload.to,
          behavior: payload.behavior,
        });
        return success(result, Math.round(performance.now() - started));
      }
      default: {
        return failure("INVALID_REQUEST", `Unsupported content action: ${String(action)}`);
      }
    }
  } catch (error) {
    const { code, message } = errorCodeOf(error, "EXTRACTION_FAILED");
    return failure(code, message);
  }
}

function isContentRequest(message: unknown): message is ContentRequest {
  if (!message || typeof message !== "object") return false;
  return (message as { __bridge?: unknown }).__bridge === true;
}

const globalScope = globalThis as typeof globalThis & {
  __bridgeContentScriptLoaded__?: boolean;
};

if (!globalScope.__bridgeContentScriptLoaded__) {
  globalScope.__bridgeContentScriptLoaded__ = true;

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!isContentRequest(message)) return false;
    handleRequest(message)
      .then((result) => sendResponse(result))
      .catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        sendResponse(failure("INTERNAL_ERROR", text));
      });
    return true;
  });

  try {
    tracker.start(document.documentElement);
  } catch {
    /* document may not be ready yet in exotic frames */
  }
}
