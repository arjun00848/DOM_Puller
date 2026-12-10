import { describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import type { ResponseMessage } from "@bridge/shared";
import { ConnectionManager } from "../../src/websocket/connection-manager.js";
import { RequestRouter } from "../../src/websocket/request-router.js";
import { fakeSocket, registerFake, silentLogger } from "../helpers.js";

function respondingSocket(manager: ConnectionManager): WebSocket {
  return fakeSocket({
    send: (text: string) => {
      const message = JSON.parse(text) as { requestId: string; action: string };
      setTimeout(() => {
        const reply: ResponseMessage = {
          type: "RESPONSE",
          requestId: message.requestId,
          success: true,
          data: { echo: message.action },
          durationMs: 2,
        };
        manager.handleResponse(reply);
      }, 5);
    },
  });
}

describe("RequestRouter request/response correlation", () => {
  it("routes a request to the extension and returns data", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000);

    const result = await router.request("GET_ACTIVE_TAB");
    expect(result.data).toEqual({ echo: "GET_ACTIVE_TAB" });
    expect(result.requestId).toMatch(/^req_/);
  });

  it("supports concurrent in-flight requests without mixing them up", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000);

    const [a, b, c] = await Promise.all([
      router.request("GET_ACTIVE_TAB"),
      router.request("LIST_TABS"),
      router.request("EXTRACT_LINKS"),
    ]);

    expect(a.data).toEqual({ echo: "GET_ACTIVE_TAB" });
    expect(b.data).toEqual({ echo: "LIST_TABS" });
    expect(c.data).toEqual({ echo: "EXTRACT_LINKS" });
    expect(manager.pendingCount()).toBe(0);
  });

  it("throws a typed error when no extension is connected", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    const router = new RequestRouter(manager, silentLogger, 1_000);
    await expect(router.request("GET_ACTIVE_TAB")).rejects.toMatchObject({
      code: "EXTENSION_NOT_CONNECTED",
    });
  });

  it("propagates extension failure codes", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    const socket = fakeSocket({
      send: (text: string) => {
        const message = JSON.parse(text) as { requestId: string };
        setTimeout(() => {
          manager.handleResponse({
            type: "RESPONSE",
            requestId: message.requestId,
            success: false,
            error: { code: "TAB_NOT_FOUND", message: "No such tab" },
          });
        }, 5);
      },
    });
    registerFake(manager, socket);
    const router = new RequestRouter(manager, silentLogger, 1_000);

    await expect(router.request("EXTRACT_LINKS", { tabId: 999 })).rejects.toMatchObject({
      code: "TAB_NOT_FOUND",
      message: "No such tab",
    });
  });

  it("times out silent extensions", async () => {
    const manager = new ConnectionManager(silentLogger, 30);
    registerFake(manager, fakeSocket());
    const router = new RequestRouter(manager, silentLogger, 30);

    await expect(router.request("GET_ACTIVE_TAB")).rejects.toMatchObject({
      code: "EXTRACTION_TIMEOUT",
    });
  });

  it("rejects non read-only actions before sending", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000);

    await expect(
      router.request("CLICK_BUTTON" as unknown as "GET_ACTIVE_TAB"),
    ).rejects.toThrow(/not permitted/i);
  });
});
