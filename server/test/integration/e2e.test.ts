import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const TOKEN = "e2e-test-token-abcdefghijklmnopqrstuvwxyz";
const EXTENSION_ORIGIN = `chrome-extension://${"a".repeat(32)}`;

const pageContent = {
  headings: [
    {
      type: "heading",
      tag: "h1",
      selector: "h1",
      path: "html > body > h1",
      visible: true,
      level: 1,
      text: "End to End",
      id: null,
    },
  ],
  paragraphs: [],
  links: [],
  images: [],
  tables: [],
  lists: [],
  forms: [],
  buttons: [],
  breadcrumbs: [],
  metadata: {},
  mainContentText: "End to End",
  stats: { elementsVisited: 3, truncated: false, durationMs: 1, mainRegionSelector: "body" },
};

const activeTab = {
  tabId: 42,
  windowId: 1,
  index: 0,
  active: true,
  url: "https://example.com/",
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
};

async function connectExtension(port: number): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: EXTENSION_ORIGIN });
  await once(ws, "open");
  ws.send(
    JSON.stringify({
      type: "REGISTER",
      clientId: "chrome-extension",
      version: "1.0.0",
      protocolVersion: "1.0.0",
      token: TOKEN,
    }),
  );

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("registration ack timeout")), 5_000);
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString()) as { type?: string; success?: boolean };
      if (message.type === "REGISTER_ACK" && message.success) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  ws.on("message", (raw) => {
    const message = JSON.parse(raw.toString()) as { type?: string; requestId?: string; action?: string };
    if (message.type !== "REQUEST" || !message.requestId) return;
    const respond = (data: unknown): void => {
      ws.send(
        JSON.stringify({
          type: "RESPONSE",
          requestId: message.requestId,
          success: true,
          data,
          durationMs: 1,
        }),
      );
    };
    switch (message.action) {
      case "GET_ACTIVE_TAB":
        respond(activeTab);
        break;
      case "EXTRACT_PAGE_CONTENT":
        respond(pageContent);
        break;
      case "LIST_TABS":
        respond({ tabs: [activeTab], count: 1 });
        break;
      default:
        respond({ ok: true, action: message.action });
    }
  });

  return ws;
}

async function waitForPort(port: number, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: EXTENSION_ORIGIN });
      await once(ws, "open");
      ws.close();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("server did not start listening in time");
}

describe("end-to-end MCP -> bridge -> extension", () => {
  const cleanup: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const fn of cleanup.reverse()) {
      try {
        await fn();
      } catch {
        /* ignore */
      }
    }
    cleanup.length = 0;
  });

  it("serves browser.get_active_tab and browser.get_page_content through stdio", async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const serverRoot = fileURLToPath(new URL("../../", import.meta.url));
    const entry = fileURLToPath(new URL("../../src/index.ts", import.meta.url));

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (typeof value === "string") env[key] = value;
    }
    env["BRIDGE_PORT"] = String(port);
    env["BRIDGE_TOKEN"] = TOKEN;
    env["LOG_LEVEL"] = "error";

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", entry],
      cwd: serverRoot,
      env,
      stderr: "pipe",
    });

    const client = new Client({ name: "e2e-test-client", version: "1.0.0" });
    await client.connect(transport);
    cleanup.push(() => client.close());

    await waitForPort(port);
    const ws = await connectExtension(port);
    cleanup.push(async () => {
      ws.close();
    });

    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name);
    expect(names).toContain("browser.get_active_tab");
    expect(names).toContain("browser.get_page_content");
    expect(names).toContain("browser.get_connection_status");
    expect(names).toContain("browser.click");
    expect(names).toContain("browser.type_text");
    expect(names).toContain("browser.press_key");
    expect(names).toContain("browser.scroll");

    // Write mode is off by default, so write tools fail fast with WRITE_DISABLED.
    const blockedClick = await client.callTool({
      name: "browser.click",
      arguments: { text: "Send" },
    });
    const blockedBody = blockedClick.structuredContent as Record<string, unknown>;
    expect(blockedClick.isError).toBe(true);
    expect((blockedBody.error as { code: string }).code).toBe("WRITE_DISABLED");

    const active = await client.callTool({ name: "browser.get_active_tab", arguments: {} });
    const activeBody = active.structuredContent as Record<string, unknown>;
    expect(active.isError).toBeFalsy();
    expect(activeBody.success).toBe(true);
    expect((activeBody.data as { tabId: number }).tabId).toBe(42);

    const content = await client.callTool({
      name: "browser.get_page_content",
      arguments: { tabId: 42 },
    });
    const contentBody = content.structuredContent as Record<string, unknown>;
    expect(content.isError).toBeFalsy();
    expect(contentBody.success).toBe(true);

    const [first, second] = await Promise.all([
      client.callTool({ name: "browser.get_active_tab", arguments: {} }),
      client.callTool({ name: "browser.get_page_content", arguments: { tabId: 42 } }),
    ]);
    expect(first.isError).toBeFalsy();
    expect(second.isError).toBeFalsy();
  });
});
