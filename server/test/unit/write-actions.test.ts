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

describe("write action capability policy", () => {
  it("refuses write actions when write mode is disabled", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000, false);

    await expect(
      router.request("CLICK_ELEMENT", { target: { text: "Send" } }),
    ).rejects.toMatchObject({ code: "WRITE_DISABLED" });
    expect(manager.pendingCount()).toBe(0);
  });

  it("routes write actions when write mode is enabled", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000, true);

    const result = await router.request("CLICK_ELEMENT", { target: { text: "Send" } });
    expect(result.data).toEqual({ echo: "CLICK_ELEMENT" });
  });

  it("still rejects unknown actions even in write mode", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, respondingSocket(manager));
    const router = new RequestRouter(manager, silentLogger, 1_000, true);

    await expect(
      router.request("CLICK_BUTTON" as unknown as "CLICK_ELEMENT"),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });
});
