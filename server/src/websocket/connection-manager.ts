import { WebSocket } from "ws";
import type { ResponseMessage } from "@bridge/shared";
import { BridgeError } from "../shared/errors.js";
import type { ExtensionConnectionStatus, PendingRequest } from "../shared/types.js";
import type { Logger } from "../logger.js";

export interface ExtensionConnection {
  sessionId: string;
  socket: WebSocket;
  clientId: string;
  extensionVersion: string;
  protocolVersion: string;
  origin: string | null;
  extensionId: string | null;
  connectedAt: number;
  lastPongAt: number;
  isAlive: boolean;
}

export interface NewConnection {
  sessionId: string;
  socket: WebSocket;
  clientId: string;
  extensionVersion: string;
  protocolVersion: string;
  origin: string | null;
  extensionId: string | null;
}

function isoOrNull(timestamp: number | null): string | null {
  return timestamp === null ? null : new Date(timestamp).toISOString();
}

export class ConnectionManager {
  private readonly connections = new Map<string, ExtensionConnection>();
  private readonly pending = new Map<string, PendingRequest>();
  private primarySessionId: string | null = null;

  constructor(
    private readonly logger: Logger,
    private readonly defaultTimeoutMs: number,
  ) {}

  register(input: NewConnection): ExtensionConnection {
    const now = Date.now();
    const connection: ExtensionConnection = {
      ...input,
      connectedAt: now,
      lastPongAt: now,
      isAlive: true,
    };
    this.connections.set(connection.sessionId, connection);
    this.primarySessionId = connection.sessionId;
    this.logger.info("Extension registered", {
      sessionId: connection.sessionId,
      extensionVersion: connection.extensionVersion,
      protocolVersion: connection.protocolVersion,
      extensionId: connection.extensionId,
      total: this.connections.size,
    });
    return connection;
  }

  unregister(sessionId: string): void {
    const connection = this.connections.get(sessionId);
    this.connections.delete(sessionId);
    this.rejectPendingForSession(sessionId);

    if (this.primarySessionId === sessionId) {
      this.primarySessionId = null;
      let newest: ExtensionConnection | null = null;
      for (const candidate of this.connections.values()) {
        if (!newest || candidate.connectedAt > newest.connectedAt) newest = candidate;
      }
      this.primarySessionId = newest?.sessionId ?? null;
    }

    if (connection) {
      this.logger.info("Extension disconnected", {
        sessionId,
        remaining: this.connections.size,
      });
    }
  }

  getPrimary(): ExtensionConnection | null {
    if (this.primarySessionId) {
      const primary = this.connections.get(this.primarySessionId);
      if (primary && primary.socket.readyState === WebSocket.OPEN) return primary;
    }
    const fallback = this.getOpenConnections().at(-1) ?? null;
    this.primarySessionId = fallback?.sessionId ?? null;
    return fallback;
  }

  getConnection(sessionId: string): ExtensionConnection | null {
    return this.connections.get(sessionId) ?? null;
  }

  getOpenConnections(): ExtensionConnection[] {
    return [...this.connections.values()].filter(
      (connection) => connection.socket.readyState === WebSocket.OPEN,
    );
  }

  get count(): number {
    return this.connections.size;
  }

  touchPong(sessionId: string): void {
    const connection = this.connections.get(sessionId);
    if (!connection) return;
    connection.lastPongAt = Date.now();
    connection.isAlive = true;
  }

  markPingSent(sessionId: string): void {
    const connection = this.connections.get(sessionId);
    if (connection) connection.isAlive = false;
  }

  isAlive(sessionId: string): boolean {
    return this.connections.get(sessionId)?.isAlive ?? false;
  }

  send(sessionId: string, message: Record<string, unknown>): boolean {
    const connection = this.connections.get(sessionId);
    if (!connection || connection.socket.readyState !== WebSocket.OPEN) return false;
    try {
      connection.socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      this.logger.warn("Failed to send to extension", {
        sessionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  expectResponse(
    requestId: string,
    sessionId: string,
    action: string,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<ResponseMessage> {
    return new Promise<ResponseMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(
          new BridgeError(
            "EXTRACTION_TIMEOUT",
            `Request '${action}' timed out after ${timeoutMs}ms`,
            { requestId, action },
          ),
        );
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(requestId, {
        requestId,
        sessionId,
        action,
        createdAt: Date.now(),
        timer,
        resolve,
        reject,
      });
    });
  }

  handleResponse(message: ResponseMessage): void {
    const pending = this.pending.get(message.requestId);
    if (!pending) {
      this.logger.debug("Received response for unknown request", {
        requestId: message.requestId,
      });
      return;
    }
    clearTimeout(pending.timer);
    this.pending.delete(message.requestId);
    pending.resolve(message);
  }

  cancelPending(requestId: string, error: BridgeError): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);
    pending.reject(error);
  }

  pendingCount(sessionId?: string): number {
    if (!sessionId) return this.pending.size;
    let count = 0;
    for (const request of this.pending.values()) {
      if (request.sessionId === sessionId) count += 1;
    }
    return count;
  }

  status(): ExtensionConnectionStatus {
    const primary = this.getPrimary();
    return {
      connected: primary !== null,
      extensionCount: this.connections.size,
      sessionId: primary?.sessionId ?? null,
      extensionVersion: primary?.extensionVersion ?? null,
      protocolVersion: primary?.protocolVersion ?? null,
      extensionId: primary?.extensionId ?? null,
      connectedAt: primary ? isoOrNull(primary.connectedAt) : null,
      lastPongAt: primary ? isoOrNull(primary.lastPongAt) : null,
      pendingRequests: this.pending.size,
    };
  }

  rejectAllPending(error: BridgeError): void {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(requestId);
    }
  }

  clear(): void {
    this.rejectAllPending(
      new BridgeError("EXTENSION_NOT_CONNECTED", "Bridge server is shutting down"),
    );
    this.connections.clear();
    this.primarySessionId = null;
  }

  private rejectPendingForSession(sessionId: string): void {
    for (const [requestId, pending] of this.pending) {
      if (pending.sessionId !== sessionId) continue;
      clearTimeout(pending.timer);
      this.pending.delete(requestId);
      pending.reject(
        new BridgeError(
          "EXTENSION_NOT_CONNECTED",
          "The Chrome extension disconnected before responding",
          { requestId, action: pending.action },
        ),
      );
    }
  }
}
