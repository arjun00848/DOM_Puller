import { describe, expect, it, vi } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ActionName } from "@bridge/shared";
import { BridgeError } from "../../src/shared/errors.js";
import type { RequestRouter } from "../../src/websocket/request-router.js";
import { createBrowserTools } from "../../src/mcp/tools/browser-tools.js";
import { createDomTools } from "../../src/mcp/tools/dom-tools.js";
import { createExtractionTools } from "../../src/mcp/tools/extraction-tools.js";
import type { ToolContext } from "../../src/mcp/tools/tool-utils.js";

type RequestImpl = (
  action: ActionName,
  payload?: Record<string, unknown>,
) => Promise<{ requestId: string; data: unknown; durationMs?: number; cached?: boolean }>;

function makeContext(requestImpl: RequestImpl, connected = true): {
  ctx: ToolContext;
  request: ReturnType<typeof vi.fn>;
} {
  const request = vi.fn(requestImpl);
  const ctx = {
    router: {
      request,
      status: () => ({
        connected,
        extensionCount: connected ? 1 : 0,
        sessionId: connected ? "sess_1" : null,
        extensionVersion: connected ? "1.0.0" : null,
        protocolVersion: connected ? "1.0.0" : null,
        extensionId: connected ? "a".repeat(32) : null,
        connectedAt: connected ? new Date().toISOString() : null,
        lastPongAt: connected ? new Date().toISOString() : null,
        pendingRequests: 0,
      }),
    } as unknown as RequestRouter,
    getRecentEvents: () => [],
  };
  return { ctx, request };
}

function envelope(result: CallToolResult): Record<string, unknown> {
  const value = result.structuredContent;
  if (!value) throw new Error("missing structuredContent");
  return value as Record<string, unknown>;
}

const activeTabEnvelope = {
  requestId: "req_active",
  durationMs: 3,
  data: {
    tabId: 11,
    windowId: 1,
    index: 0,
    active: true,
    url: "https://example.com",
    title: "Example",
    domain: "example.com",
    faviconUrl: null,
    status: "complete",
    restricted: false,
    audible: false,
    pinned: false,
    lastAccessed: null,
    page: null,
    contentScriptAvailable: true,
  },
};

const emptyPageContent = {
  headings: [],
  paragraphs: [],
  links: [],
  images: [],
  tables: [],
  lists: [],
  forms: [],
  buttons: [],
  breadcrumbs: [],
  metadata: {},
  mainContentText: "",
  stats: {},
};

describe("MCP tool responses", () => {
  it("returns a successful get_active_tab envelope", async () => {
    const { ctx } = makeContext(async () => activeTabEnvelope);
    const browser = createBrowserTools(ctx);
    const result = await browser.getActiveTab();
    const body = envelope(result);
    expect(result.isError).toBeFalsy();
    expect(body.success).toBe(true);
    expect(body.tool).toBe("browser.get_active_tab");
    expect((body.data as { tabId: number }).tabId).toBe(11);
    expect(body.requestId).toBe("req_active");
  });

  it("maps bridge errors into structured tool errors", async () => {
    const { ctx } = makeContext(async () => {
      throw new BridgeError("EXTENSION_NOT_CONNECTED", "No extension");
    });
    const browser = createBrowserTools(ctx);
    const result = await browser.getActiveTab();
    const body = envelope(result);
    expect(result.isError).toBe(true);
    expect(body.success).toBe(false);
    expect((body.error as { code: string }).code).toBe("EXTENSION_NOT_CONNECTED");
  });

  it("flags empty page content instead of returning silent empties", async () => {
    const { ctx } = makeContext(async (action) => {
      if (action === "GET_ACTIVE_TAB") return activeTabEnvelope;
      return { requestId: "req_content", data: emptyPageContent };
    });
    const dom = createDomTools(ctx);
    const result = await dom.getPageContent({});
    const body = envelope(result);
    expect(result.isError).toBe(true);
    expect((body.error as { code: string }).code).toBe("EMPTY_PAGE_CONTENT");
  });

  it("passes search parameters through to the extension", async () => {
    const { ctx, request } = makeContext(async (action) => {
      if (action === "GET_ACTIVE_TAB") return activeTabEnvelope;
      return {
        requestId: "req_search",
        data: { query: "hello", caseSensitive: true, matchCount: 0, matches: [] },
      };
    });
    const dom = createDomTools(ctx);
    const result = await dom.searchPage({ query: "hello", caseSensitive: true, maxResults: 10 });
    expect(result.isError).toBeFalsy();

    const searchCall = request.mock.calls.find((call) => call[0] === "SEARCH_PAGE");
    expect(searchCall).toBeTruthy();
    expect(searchCall?.[1]).toMatchObject({
      query: "hello",
      caseSensitive: true,
      maxResults: 10,
    });
  });

  it("extraction tools call the correct action", async () => {
    const { ctx, request } = makeContext(async (action) => {
      if (action === "GET_ACTIVE_TAB") return activeTabEnvelope;
      return { requestId: "req_links", data: [] };
    });
    const extraction = createExtractionTools(ctx);
    const result = await extraction.extractLinks({});
    expect(result.isError).toBeFalsy();
    expect(request.mock.calls.some((call) => call[0] === "EXTRACT_LINKS")).toBe(true);
  });

  it("reports connection status without contacting the extension", async () => {
    const { ctx, request } = makeContext(async () => activeTabEnvelope, false);
    const browser = createBrowserTools(ctx);
    const result = await browser.getConnectionStatus();
    const body = envelope(result);
    expect(result.isError).toBeFalsy();
    expect(body.extensionConnected).toBe(false);
    expect((body.data as { connected: boolean }).connected).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
