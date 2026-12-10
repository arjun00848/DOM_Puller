import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import {
  HEARTBEAT_INTERVAL_MS,
  PROTOCOL_VERSION,
  REGISTRATION_TIMEOUT_MS,
  SERVER_VERSION,
  type EventMessage,
} from "@bridge/shared";
import type { ServerConfig } from "../config.js";
import type { Logger } from "../logger.js";
import { BridgeError } from "../shared/errors.js";
import { tokensMatch, validateOrigin } from "../security/authentication.js";
import { validateFrame } from "../security/validation.js";
import type { ConnectionManager } from "./connection-manager.js";

interface SocketState {
  registered: boolean;
  sessionId: string | null;
  registrationTimer: ReturnType<typeof setTimeout> | null;
  origin: string | null;
  extensionId: string | null;
}

export interface RecentEvent {
  event: string;
  timestamp: number;
  data?: unknown;
}

function protocolMajor(version: string): string {
  return version.split(".")[0] ?? version;
}

export class BridgeWebSocketServer {
  private wss: WebSocketServer | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly states = new WeakMap<WebSocket, SocketState>();
  private readonly recentEvents: RecentEvent[] = [];
  private listeningPort = 0;

  constructor(
    private readonly config: ServerConfig,
    private readonly connections: ConnectionManager,
    private readonly logger: Logger,
  ) {}

  get port(): number {
    return this.listeningPort;
  }

  getRecentEvents(limit = 10): RecentEvent[] {
    return this.recentEvents.slice(-Math.max(1, limit));
  }

  async start(): Promise<number> {
    if (this.wss) return this.listeningPort;

    const wss = new WebSocketServer({
      host: this.config.host,
      port: this.config.port,
      maxPayload: this.config.maxMessageBytes,
      perMessageDeflate: false,
    });
    this.wss = wss;

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        wss.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        wss.off("error", onError);
        resolve();
      };
      wss.once("error", onError);
      wss.once("listening", onListening);
    });

    const address = wss.address();
    this.listeningPort = typeof address === "object" && address ? address.port : this.config.port;

    wss.on("connection", (socket, request) => this.handleConnection(socket, request));
    wss.on("error", (error) => {
      this.logger.error("WebSocket server error", { reason: error.message });
    });

    this.startHeartbeat();
    this.logger.info("WebSocket bridge listening", {
      host: this.config.host,
      port: this.listeningPort,
      maxMessageBytes: this.config.maxMessageBytes,
    });
    return this.listeningPort;
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const wss = this.wss;
    this.wss = null;
    if (!wss) return;
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        /* ignore */
      }
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    this.logger.info("WebSocket bridge stopped");
  }

  private handleConnection(socket: WebSocket, request: import("node:http").IncomingMessage): void {
    const origin = request.headers.origin ?? null;
    const originResult = validateOrigin(
      origin,
      this.config.allowedOrigins,
      this.config.allowMissingOrigin,
    );

    if (!originResult.allowed) {
      this.logger.warn("Rejected WebSocket connection", {
        origin,
        reason: originResult.reason,
        remoteAddress: request.socket.remoteAddress,
      });
      socket.close(1008, "Forbidden origin");
      return;
    }

    const state: SocketState = {
      registered: false,
      sessionId: null,
      registrationTimer: null,
      origin,
      extensionId: originResult.extensionId,
    };
    this.states.set(socket, state);

    state.registrationTimer = setTimeout(() => {
      if (state.registered) return;
      this.logger.warn("Closing unregistered socket after timeout");
      socket.close(1008, "Registration timeout");
    }, REGISTRATION_TIMEOUT_MS);

    socket.on("message", (raw) => this.handleRawMessage(socket, raw));
    socket.on("pong", () => {
      if (state.sessionId) this.connections.touchPong(state.sessionId);
    });
    socket.on("error", (error) => {
      this.logger.warn("WebSocket client error", { reason: error.message });
    });
    socket.on("close", (code, reason) => {
      if (state.registrationTimer) {
        clearTimeout(state.registrationTimer);
        state.registrationTimer = null;
      }
      if (state.sessionId) {
        this.connections.unregister(state.sessionId);
        state.sessionId = null;
      }
      this.logger.debug("WebSocket client closed", {
        code,
        reason: reason.toString().slice(0, 200),
      });
    });

    this.logger.debug("WebSocket connection opened", {
      origin,
      originVerified: originResult.allowed,
      remoteAddress: request.socket.remoteAddress,
    });
  }

  private handleRawMessage(socket: WebSocket, raw: RawData): void {
    const state = this.states.get(socket);
    if (!state) return;

    const validation = validateFrame(raw as string | Buffer, this.config.maxMessageBytes);
    if (!validation.ok || !validation.message) {
      const error = validation.error ?? "INVALID";
      this.logger.warn("Rejected WebSocket frame", { error });
      if (error === "MESSAGE_TOO_LARGE") socket.close(1009, "Message too large");
      return;
    }

    const message = validation.message;

    if (message.type === "REGISTER") {
      this.handleRegister(socket, state, message);
      return;
    }

    if (!state.registered || !state.sessionId) {
      this.logger.warn("Received message before registration", { type: message.type });
      socket.close(1008, "Registration required");
      return;
    }

    switch (message.type) {
      case "RESPONSE":
        this.connections.handleResponse(message);
        break;
      case "PING":
        this.connections.send(state.sessionId, {
          type: "PONG",
          ...(message.id !== undefined ? { id: message.id } : {}),
          timestamp: Date.now(),
        });
        break;
      case "PONG":
        this.connections.touchPong(state.sessionId);
        break;
      case "EVENT":
        this.recordEvent(message);
        break;
      default:
        break;
    }
  }

  private handleRegister(
    socket: WebSocket,
    state: SocketState,
    message: Extract<import("@bridge/shared").ClientMessage, { type: "REGISTER" }>,
  ): void {
    if (state.registered) {
      this.sendAck(socket, {
        success: false,
        serverVersion: SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        error: { code: "INVALID_REQUEST", message: "Already registered" },
      });
      return;
    }

    if (this.connections.count >= this.config.maxConnections) {
      this.sendAck(socket, {
        success: false,
        serverVersion: SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        error: { code: "INTERNAL_ERROR", message: "Too many extension connections" },
      });
      return;
    }

    if (!tokensMatch(this.config.token, message.token)) {
      this.logger.warn("Rejected registration: invalid token", {
        extensionVersion: message.version,
        origin: state.origin,
      });
      this.sendAck(socket, {
        success: false,
        serverVersion: SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        error: { code: "UNAUTHORIZED", message: "Invalid pairing token" },
      });
      setTimeout(() => {
        try {
          socket.close(1008, "Unauthorized");
        } catch {
          /* ignore */
        }
      }, 100);
      return;
    }

    if (protocolMajor(message.protocolVersion) !== protocolMajor(PROTOCOL_VERSION)) {
      this.sendAck(socket, {
        success: false,
        serverVersion: SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        error: {
          code: "VALIDATION_ERROR",
          message: `Incompatible protocol version '${message.protocolVersion}' (server ${PROTOCOL_VERSION})`,
        },
      });
      return;
    }

    if (state.registrationTimer) {
      clearTimeout(state.registrationTimer);
      state.registrationTimer = null;
    }

    const sessionId = `sess_${randomUUID()}`;

    this.connections.register({
      sessionId,
      socket,
      clientId: message.clientId,
      extensionVersion: message.version,
      protocolVersion: message.protocolVersion,
      origin: state.origin,
      extensionId: state.extensionId,
    });

    state.registered = true;
    state.sessionId = sessionId;

    this.sendAck(socket, {
      success: true,
      sessionId,
      serverVersion: SERVER_VERSION,
      protocolVersion: PROTOCOL_VERSION,
    });
  }

  private sendAck(socket: WebSocket, ack: Record<string, unknown>): void {
    try {
      socket.send(JSON.stringify({ type: "REGISTER_ACK", ...ack }));
    } catch (error) {
      this.logger.warn("Failed to send registration ack", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private recordEvent(message: EventMessage): void {
    this.recentEvents.push({
      event: message.event,
      timestamp: message.timestamp,
      ...(message.data !== undefined ? { data: message.data } : {}),
    });
    if (this.recentEvents.length > 50) this.recentEvents.shift();
    this.logger.debug("Browser event", { event: message.event });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const interval = Math.max(5_000, this.config.heartbeatIntervalMs || HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer = setInterval(() => {
      for (const connection of this.connections.getOpenConnections()) {
        if (!this.connections.isAlive(connection.sessionId)) {
          this.logger.warn("Terminating unresponsive extension", {
            sessionId: connection.sessionId,
          });
          try {
            connection.socket.terminate();
          } catch {
            /* ignore */
          }
          continue;
        }
        this.connections.markPingSent(connection.sessionId);
        try {
          connection.socket.ping();
        } catch {
          /* ignore */
        }
      }
    }, interval);
    this.heartbeatTimer.unref?.();
  }
}

export { BridgeError };
