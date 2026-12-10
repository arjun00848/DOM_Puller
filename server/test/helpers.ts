import type { WebSocket } from "ws";
import type { Logger } from "../src/logger.js";
import type { NewConnection, ConnectionManager } from "../src/websocket/connection-manager.js";

export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function fakeSocket(overrides: Partial<Record<string, unknown>> = {}): WebSocket {
  return {
    readyState: 1,
    send: () => undefined,
    terminate: () => undefined,
    ping: () => undefined,
    ...overrides,
  } as unknown as WebSocket;
}

export function registerFake(
  manager: ConnectionManager,
  socket: WebSocket,
  sessionId = "sess_test",
): NewConnection {
  const connection: NewConnection = {
    sessionId,
    socket,
    clientId: "chrome-extension",
    extensionVersion: "1.0.0",
    protocolVersion: "1.0.0",
    origin: `chrome-extension://${"a".repeat(32)}`,
    extensionId: "a".repeat(32),
  };
  manager.register(connection);
  return connection;
}

export function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3_000,
  intervalMs = 10,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for condition"));
      }
    }, intervalMs);
  });
}
