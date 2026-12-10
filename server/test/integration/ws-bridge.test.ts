import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { ServerConfig } from "../../src/config.js";
import { BridgeWebSocketServer } from "../../src/websocket/websocket-server.js";
import { ConnectionManager } from "../../src/websocket/connection-manager.js";
import { RequestRouter } from "../../src/websocket/request-router.js";
import { silentLogger, waitForCondition } from "../helpers.js";

const TOKEN = "test-token-abcdefghijklmnopqrstuvwxyz";
const EXTENSION_ORIGIN = `chrome-extension://${"a".repeat(32)}`;

interface ServerMessageLike {
  type: string;
  requestId?: string;
  action?: string;
  success?: boolean;
  error?: { code: string };
  data?: unknown;
}

class Harness {
  readonly messages: ServerMessageLike[] = [];
  private readonly listeners = new Set<(message: ServerMessageLike) => void>();
  private readonly waiters = new Set<{
    predicate: (message: ServerMessageLike) => boolean;
    resolve: (message: ServerMessageLike) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      let message: ServerMessageLike;
      try {
        message = JSON.parse(raw.toString()) as ServerMessageLike;
      } catch {
        return;
      }
      this.messages.push(message);
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(message)) {
          clearTimeout(waiter.timer);
          this.waiters.delete(waiter);
          waiter.resolve(message);
        }
      }
      for (const listener of this.listeners) listener(message);
    });
  }

  send(message: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(message));
  }

  waitFor(
    predicate: (message: ServerMessageLike) => boolean,
    timeoutMs = 3_000,
  ): Promise<ServerMessageLike> {
    const existing = this.messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new Error("Timed out waiting for message"));
      }, timeoutMs);
      const waiter = { predicate, resolve, timer };
      this.waiters.add(waiter);
    });
  }

  onRequest(handler: (message: ServerMessageLike) => void): void {
    this.listeners.add((message) => {
      if (message.type === "REQUEST") handler(message);
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

function configFor(): ServerConfig {
  return {
    host: "127.0.0.1",
    port: 0,
    token: TOKEN,
    tokenPath: "",
    tokenGenerated: false,
    allowedOrigins: [EXTENSION_ORIGIN],
    allowMissingOrigin: true,
    maxMessageBytes: 1024 * 1024,
    requestTimeoutMs: 800,
    heartbeatIntervalMs: 15_000,
    maxConnections: 5,
    logLevel: "error",
  };
}

async function openSocket(port: number, origin?: string): Promise<WebSocket> {
  const ws = origin
    ? new WebSocket(`ws://127.0.0.1:${port}`, { origin })
    : new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return ws;
}

async function connectExtension(port: number, token = TOKEN): Promise<Harness> {
  const ws = await openSocket(port, EXTENSION_ORIGIN);
  const harness = new Harness(ws);
  harness.send({
    type: "REGISTER",
    clientId: "chrome-extension",
    version: "1.0.0",
    protocolVersion: "1.0.0",
    token,
  });
  const ack = await harness.waitFor((message) => message.type === "REGISTER_ACK");
  expect(ack.success).toBe(true);
  return harness;
}

describe("WebSocket bridge integration", () => {
  let server: BridgeWebSocketServer;
  let connections: ConnectionManager;
  let router: RequestRouter;
  let port: number;
  let harnesses: Harness[];

  beforeEach(async () => {
    harnesses = [];
    connections = new ConnectionManager(silentLogger, 800);
    router = new RequestRouter(connections, silentLogger, 800);
    server = new BridgeWebSocketServer(configFor(), connections, silentLogger);
    port = await server.start();
  });

  afterEach(async () => {
    for (const harness of harnesses) {
      try {
        await harness.close();
      } catch {
        /* ignore */
      }
    }
    connections.clear();
    await server.stop();
  });

  async function connect(token = TOKEN): Promise<Harness> {
    const harness = await connectExtension(port, token);
    harnesses.push(harness);
    return harness;
  }

  it("registers an extension and correlates a request/response", async () => {
    const ext = await connect();
    ext.onRequest((request) => {
      ext.send({
        type: "RESPONSE",
        requestId: request.requestId,
        success: true,
        data: { echo: request.action },
        durationMs: 1,
      });
    });

    const result = await router.request("GET_ACTIVE_TAB");
    expect(result.data).toEqual({ echo: "GET_ACTIVE_TAB" });
    expect(router.status().connected).toBe(true);
  });

  it("handles multiple concurrent requests in both directions", async () => {
    const ext = await connect();
    const delays: Record<string, number> = {
      GET_ACTIVE_TAB: 30,
      LIST_TABS: 5,
      EXTRACT_LINKS: 15,
    };
    ext.onRequest((request) => {
      const delay = delays[request.action ?? ""] ?? 0;
      setTimeout(() => {
        ext.send({
          type: "RESPONSE",
          requestId: request.requestId,
          success: true,
          data: { echo: request.action },
        });
      }, delay);
    });

    const [a, b, c] = await Promise.all([
      router.request("GET_ACTIVE_TAB"),
      router.request("LIST_TABS"),
      router.request("EXTRACT_LINKS"),
    ]);

    expect(a.data).toEqual({ echo: "GET_ACTIVE_TAB" });
    expect(b.data).toEqual({ echo: "LIST_TABS" });
    expect(c.data).toEqual({ echo: "EXTRACT_LINKS" });
    expect(connections.pendingCount()).toBe(0);
  });

  it("propagates extraction failures from the extension", async () => {
    const ext = await connect();
    ext.onRequest((request) => {
      ext.send({
        type: "RESPONSE",
        requestId: request.requestId,
        success: false,
        error: { code: "RESTRICTED_URL", message: "Cannot script chrome:// page" },
      });
    });

    await expect(router.request("EXTRACT_PAGE_CONTENT", { tabId: 1 })).rejects.toMatchObject({
      code: "RESTRICTED_URL",
    });
  });

  it("rejects pending requests when the extension disconnects", async () => {
    const ext = await connect();
    ext.onRequest(() => {
      /* intentionally silent */
    });

    const pending = router.request("GET_ACTIVE_TAB");
    await waitForCondition(() =>
      ext.messages.some((message) => message.type === "REQUEST"),
    );
    await ext.close();

    await expect(pending).rejects.toMatchObject({ code: "EXTENSION_NOT_CONNECTED" });
    await waitForCondition(() => !router.status().connected);
  });

  it("allows reconnection after a disconnect", async () => {
    const first = await connect();
    await first.close();
    await waitForCondition(() => !router.status().connected);

    const second = await connect();
    second.onRequest((request) => {
      second.send({
        type: "RESPONSE",
        requestId: request.requestId,
        success: true,
        data: { reconnected: true },
      });
    });

    const result = await router.request("GET_ACTIVE_TAB");
    expect(result.data).toEqual({ reconnected: true });
  });

  it("rejects registration with an invalid token", async () => {
    const ws = await openSocket(port, EXTENSION_ORIGIN);
    const ext = new Harness(ws);
    harnesses.push(ext);
    ext.send({
      type: "REGISTER",
      clientId: "chrome-extension",
      version: "1.0.0",
      protocolVersion: "1.0.0",
      token: "definitely-wrong-token",
    });
    const ack = await ext.waitFor((message) => message.type === "REGISTER_ACK");
    expect(ack.success).toBe(false);
    expect(ack.error?.code).toBe("UNAUTHORIZED");
  });

  it("rejects connections from arbitrary web origins", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: "https://evil.example.com" });
    const code = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server did not close the socket")), 3_000);
      ws.once("close", (closeCode) => {
        clearTimeout(timer);
        resolve(closeCode);
      });
      ws.once("error", () => {
        /* close event carries the code */
      });
    });
    expect(code).toBe(1008);
  });

  it("records browser events sent by the extension", async () => {
    const ext = await connect();
    ext.send({ type: "EVENT", event: "TAB_ACTIVATED", timestamp: Date.now(), data: { tabId: 5 } });
    await waitForCondition(() => server.getRecentEvents(5).length > 0);
    const events = server.getRecentEvents(5);
    expect(events.at(-1)?.event).toBe("TAB_ACTIVATED");
  });
});
