import { describe, expect, it, vi } from "vitest";
import type { ResponseMessage } from "@bridge/shared";
import { ConnectionManager } from "../../src/websocket/connection-manager.js";
import { BridgeError } from "../../src/shared/errors.js";
import { fakeSocket, registerFake, silentLogger } from "../helpers.js";

function response(requestId: string, data: unknown): ResponseMessage {
  return { type: "RESPONSE", requestId, success: true, data };
}

describe("ConnectionManager", () => {
  it("registers a connection and reports status", () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());

    const status = manager.status();
    expect(status.connected).toBe(true);
    expect(status.extensionCount).toBe(1);
    expect(status.sessionId).toBe("sess_test");
    expect(manager.pendingCount()).toBe(0);
  });

  it("resolves expected responses by request id", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());

    const promise = manager.expectResponse("req_a", "sess_test", "GET_ACTIVE_TAB", 1_000);
    manager.handleResponse(response("req_a", { tabId: 7 }));

    const result = await promise;
    expect(result.data).toEqual({ tabId: 7 });
    expect(manager.pendingCount()).toBe(0);
  });

  it("times out requests that are never answered", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());

    await expect(
      manager.expectResponse("req_timeout", "sess_test", "EXTRACT_LINKS", 30),
    ).rejects.toMatchObject({ code: "EXTRACTION_TIMEOUT" });
    manager.clear();
  });

  it("correlates multiple concurrent responses", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());

    const first = manager.expectResponse("req_1", "sess_test", "GET_ACTIVE_TAB", 1_000);
    const second = manager.expectResponse("req_2", "sess_test", "LIST_TABS", 1_000);

    manager.handleResponse(response("req_2", { order: "second" }));
    manager.handleResponse(response("req_1", { order: "first" }));

    await expect(first).resolves.toMatchObject({ data: { order: "first" } });
    await expect(second).resolves.toMatchObject({ data: { order: "second" } });
  });

  it("rejects pending requests when the extension disconnects", async () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());

    const pending = manager.expectResponse("req_x", "sess_test", "EXTRACT_LINKS", 1_000);
    manager.unregister("sess_test");

    await expect(pending).rejects.toBeInstanceOf(BridgeError);
    await expect(pending).rejects.toMatchObject({ code: "EXTENSION_NOT_CONNECTED" });
    expect(manager.status().connected).toBe(false);
  });

  it("ignores responses for unknown requests", () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    registerFake(manager, fakeSocket());
    manager.handleResponse(response("unknown", {}));
    expect(manager.pendingCount()).toBe(0);
  });

  it("sends messages only to open sockets", () => {
    const manager = new ConnectionManager(silentLogger, 1_000);
    const send = vi.fn();
    registerFake(manager, fakeSocket({ send }));

    expect(manager.send("sess_test", { hello: "world" })).toBe(true);
    expect(send).toHaveBeenCalledOnce();

    const closedManager = new ConnectionManager(silentLogger, 1_000);
    registerFake(closedManager, fakeSocket({ readyState: 3 }));
    expect(closedManager.send("sess_test", { hello: "world" })).toBe(false);
  });
});
