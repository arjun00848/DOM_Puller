import type {
  ActiveTabResult,
  CommandResult,
  PageInfo,
  PageMetadata,
  TabInfo,
  TabMetadataResult,
} from "@bridge/shared";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  PING_CONTENT_ACTION,
} from "@bridge/shared";
import { BridgeError } from "../shared/errors.js";
import type { Logger } from "../shared/logger.js";

const RESTRICTED_SCHEMES = new Set([
  "chrome:",
  "chrome-extension:",
  "chrome-untrusted:",
  "edge:",
  "about:",
  "devtools:",
  "view-source:",
  "brave:",
  "opera:",
  "vivaldi:",
  "moz-extension:",
  "data:",
  "javascript:",
]);

const RESTRICTED_HOSTS = new Set([
  "chrome.google.com/webstore",
  "chromewebstore.google.com",
]);

const ALLOWED_SCHEMES = new Set(["http:", "https:", "file:"]);

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new BridgeError("EXTRACTION_TIMEOUT", message));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRestrictedUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (!ALLOWED_SCHEMES.has(parsed.protocol)) return true;
  if (RESTRICTED_SCHEMES.has(parsed.protocol)) return true;
  if (RESTRICTED_HOSTS.has(parsed.hostname)) return true;
  return false;
}

function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") return "file";
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

export class TabManager {
  constructor(private readonly logger: Logger) {}

  toTabInfo(tab: chrome.tabs.Tab): TabInfo {
    const url = tab.url ?? null;
    return {
      tabId: tab.id ?? -1,
      windowId: tab.windowId,
      index: tab.index,
      active: tab.active,
      url,
      title: tab.title ?? null,
      domain: domainOf(url),
      faviconUrl: tab.favIconUrl ?? null,
      status: (tab.status as TabInfo["status"]) ?? null,
      restricted: isRestrictedUrl(url),
      audible: tab.audible ?? null,
      pinned: tab.pinned ?? false,
      lastAccessed: tab.lastAccessed ?? null,
    };
  }

  async getActiveTab(): Promise<chrome.tabs.Tab | null> {
    const queries: chrome.tabs.QueryInfo[] = [
      { active: true, lastFocusedWindow: true },
      { active: true, currentWindow: true },
      { active: true },
    ];
    for (const query of queries) {
      try {
        const tabs = await chrome.tabs.query(query);
        const first = tabs.find((tab) => typeof tab.id === "number");
        if (first) return first;
      } catch {
        /* try next strategy */
      }
    }
    return null;
  }

  async getTabById(tabId: number): Promise<chrome.tabs.Tab | null> {
    if (!Number.isInteger(tabId) || tabId < 0) return null;
    try {
      const tab = await chrome.tabs.get(tabId);
      return tab ?? null;
    } catch {
      return null;
    }
  }

  async listTabs(): Promise<TabInfo[]> {
    const tabs = await chrome.tabs.query({});
    return tabs
      .filter((tab) => typeof tab.id === "number")
      .map((tab) => this.toTabInfo(tab))
      .sort((a, b) => {
        if (a.windowId !== b.windowId) return a.windowId - b.windowId;
        return a.index - b.index;
      });
  }

  async isContentScriptAlive(tabId: number): Promise<boolean> {
    try {
      const result = await withTimeout(
        chrome.tabs.sendMessage(tabId, {
          __bridge: true,
          action: PING_CONTENT_ACTION,
          payload: {},
        }),
        1_500,
        "Content script ping timed out",
      );
      return Boolean(result && (result as { success?: boolean }).success);
    } catch {
      return false;
    }
  }

  async ensureContentScript(tab: chrome.tabs.Tab): Promise<void> {
    const tabId = tab.id;
    if (typeof tabId !== "number") {
      throw new BridgeError("INVALID_TAB_ID", "Tab has no numeric id");
    }
    if (isRestrictedUrl(tab.url)) {
      throw new BridgeError("RESTRICTED_URL", "Chrome does not permit scripting this page", {
        url: tab.url ?? null,
      });
    }
    if (await this.isContentScriptAlive(tabId)) return;

    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ["content-script.js"],
      });
    } catch (error) {
      throw new BridgeError(
        "CONTENT_SCRIPT_UNAVAILABLE",
        "Unable to inject content script into the target tab",
        error instanceof Error ? error.message : String(error),
      );
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await delay(150);
      if (await this.isContentScriptAlive(tabId)) return;
    }

    throw new BridgeError(
      "CONTENT_SCRIPT_UNAVAILABLE",
      "Content script did not respond after injection",
      { tabId },
    );
  }

  async sendToTab<T>(
    tab: chrome.tabs.Tab,
    action: string,
    payload: Record<string, unknown>,
    timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
  ): Promise<CommandResult<T>> {
    const tabId = tab.id;
    if (typeof tabId !== "number") {
      throw new BridgeError("INVALID_TAB_ID", "Tab has no numeric id");
    }
    if (isRestrictedUrl(tab.url)) {
      throw new BridgeError("RESTRICTED_URL", "Chrome does not permit scripting this page", {
        url: tab.url ?? null,
      });
    }

    await this.ensureContentScript(tab);

    try {
      const response = await withTimeout(
        chrome.tabs.sendMessage(
          tabId,
          { __bridge: true, action, payload },
          { frameId: 0 },
        ) as Promise<CommandResult<T>>,
        timeoutMs,
        `Tab ${tabId} did not respond within ${timeoutMs}ms`,
      );
      if (!response) {
        throw new BridgeError(
          "CONTENT_SCRIPT_UNAVAILABLE",
          "Content script returned an empty response",
          { tabId },
        );
      }
      return response;
    } catch (error) {
      if (error instanceof BridgeError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const isMissingReceiver = /Receiving end does not exist|Could not establish connection/i.test(
        message,
      );
      throw new BridgeError(
        isMissingReceiver ? "CONTENT_SCRIPT_UNAVAILABLE" : "EXTRACTION_FAILED",
        message,
        { tabId },
      );
    }
  }

  async getActiveTabWithPage(): Promise<ActiveTabResult> {
    const tab = await this.getActiveTab();
    if (!tab) throw new BridgeError("NO_ACTIVE_TAB", "No active browser tab found");

    const info = this.toTabInfo(tab);
    if (info.restricted) {
      return { ...info, page: null, contentScriptAvailable: false };
    }

    try {
      const result = await this.sendToTab<PageInfo>(tab, "GET_TAB_METADATA", {}, 4_000);
      if (result.success) {
        return { ...info, page: result.data, contentScriptAvailable: true };
      }
    } catch (error) {
      this.logger.debug("Active tab page info unavailable", {
        tabId: info.tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    return { ...info, page: null, contentScriptAvailable: false };
  }

  async getTabMetadata(tab: chrome.tabs.Tab): Promise<TabMetadataResult> {
    const info = this.toTabInfo(tab);
    if (info.restricted) {
      return { tab: info, page: null, metadata: null };
    }

    let page: PageInfo | null = null;
    let metadata: PageMetadata | null = null;

    try {
      const pageResult = await this.sendToTab<PageInfo>(tab, "GET_TAB_METADATA", {}, 4_000);
      if (pageResult.success) page = pageResult.data;
    } catch {
      /* leave page null */
    }

    try {
      const metaResult = await this.sendToTab<PageMetadata>(tab, "EXTRACT_METADATA", {}, 4_000);
      if (metaResult.success) metadata = metaResult.data;
    } catch {
      /* leave metadata null */
    }

    return { tab: info, page, metadata };
  }
}
