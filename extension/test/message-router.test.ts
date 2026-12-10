import { describe, expect, it, vi } from "vitest";
import type { CommandResult } from "@bridge/shared";
import { MessageRouter } from "../src/background/message-router.js";
import type { TabManager } from "../src/background/tab-manager.js";

function makeTab(partial: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
  return {
    id: 1,
    windowId: 1,
    index: 0,
    active: true,
    url: "https://example.com/page",
    title: "Example",
    status: "complete",
    pinned: false,
    ...partial,
  } as chrome.tabs.Tab;
}

const tabInfo = {
  tabId: 1,
  windowId: 1,
  index: 0,
  active: true,
  url: "https://example.com/page",
  title: "Example",
  domain: "example.com",
  faviconUrl: null,
  status: "complete" as const,
  restricted: false,
  audible: false,
  pinned: false,
  lastAccessed: null,
};

function makeRouter(overrides: {
  tab?: chrome.tabs.Tab | null;
  sendResult?: CommandResult<unknown>;
  metadata?: unknown;
  active?: unknown;
} = {}): { router: MessageRouter; sendToTab: ReturnType<typeof vi.fn>; tabs: TabManager } {
  const tab = overrides.tab === undefined ? makeTab() : overrides.tab;
  const sendResult: CommandResult<unknown> =
    overrides.sendResult ?? { success: true, data: { url: "https://example.com/page" }, durationMs: 1 };

  const sendToTab = vi.fn(async () => sendResult);
  const fake = {
    getActiveTab: vi.fn(async () => tab),
    getTabById: vi.fn(async (id: number) => (tab && tab.id === id ? tab : null)),
    listTabs: vi.fn(async () => [tabInfo]),
    getActiveTabWithPage: vi.fn(async () => overrides.active ?? { ...tabInfo, page: null, contentScriptAvailable: true }),
    getTabMetadata: vi.fn(async () => overrides.metadata ?? { tab: tabInfo, page: null, metadata: null }),
    sendToTab,
  } as unknown as TabManager;

  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };

  return { router: new MessageRouter(fake, silent), sendToTab, tabs: fake };
}

describe("extension message router", () => {
  it("returns active tab data", async () => {
    const { router } = makeRouter({ active: { ...tabInfo, page: null, contentScriptAvailable: true } });
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r1",
      action: "GET_ACTIVE_TAB",
    });
    expect(result.success).toBe(true);
    expect((result.data as { tabId: number }).tabId).toBe(1);
  });

  it("lists tabs", async () => {
    const { router } = makeRouter();
    const result = await router.handle({ type: "REQUEST", requestId: "r2", action: "LIST_TABS" });
    expect(result.success).toBe(true);
    expect((result.data as { count: number }).count).toBe(1);
  });

  it("rejects invalid tab ids", async () => {
    const { router } = makeRouter();
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r3",
      action: "EXTRACT_LINKS",
      payload: { tabId: "abc" },
    });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_TAB_ID");
  });

  it("reports missing tabs", async () => {
    const { router } = makeRouter({ tab: null });
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r4",
      action: "EXTRACT_LINKS",
      payload: { tabId: 99 },
    });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("TAB_NOT_FOUND");
  });

  it("blocks restricted chrome pages", async () => {
    const { router } = makeRouter({ tab: makeTab({ url: "chrome://settings" }) });
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r5",
      action: "EXTRACT_LINKS",
    });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("RESTRICTED_URL");
  });

  it("maps REFRESH_PAGE_SNAPSHOT onto a forced snapshot extraction", async () => {
    const { router, sendToTab } = makeRouter({
      sendResult: {
        success: true,
        data: { url: "https://example.com/page", title: "Example", content: {}, viewport: {} },
      },
    });
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r6",
      action: "REFRESH_PAGE_SNAPSHOT",
      payload: { tabId: 1 },
    });
    expect(result.success).toBe(true);
    expect((result.data as { tabId: number }).tabId).toBe(1);
    const [, action, payload] = sendToTab.mock.calls[0] ?? [];
    expect(action).toBe("EXTRACT_DOM_SNAPSHOT");
    expect((payload as { forceRefresh: boolean }).forceRefresh).toBe(true);
  });

  it("passes through content script failures", async () => {
    const { router } = makeRouter({
      sendResult: {
        success: false,
        error: { code: "CONTENT_SCRIPT_UNAVAILABLE", message: "not injected" },
      },
    });
    const result = await router.handle({
      type: "REQUEST",
      requestId: "r7",
      action: "EXTRACT_LINKS",
      payload: { tabId: 1 },
    });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("CONTENT_SCRIPT_UNAVAILABLE");
  });
});
