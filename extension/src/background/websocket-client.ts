import type {
  BridgeSettings,
  BridgeStatus,
  ConnectionState,
} from "../shared/settings.js";
import { makeStatus } from "../shared/settings.js";
import type { Logger } from "../shared/logger.js";
import type { RequestMessage } from "@bridge/shared";
import {
  EXTENSION_CLIENT_ID,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  RECONNECT_MAX_MS,
  RECONNECT_MIN_MS,
  REGISTRATION_TIMEOUT_MS,
  parseServerMessage,
  withinSizeLimit,
} from "@bridge/shared";

export interface ClientRequestResult {
  success: boolean;
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
  durationMs?: number;
  cached?: boolean;
}

export interface BridgeWebSocketClientOptions {
  getSettings: () => Promise<BridgeSettings>;
  onRequest: (message: RequestMessage) => Promise<ClientRequestResult>;
  onStatus: (status: BridgeStatus) => void;
  logger: Logger;
}

const REQUEST_DEDUPE_WINDOW_MS = 60_000;

export class BridgeWebSocketClient {
  private ws: WebSocket | null = null;
  private state: ConnectionState = "disconnected";
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private registrationTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPongAt = 0;
  private started = false;
  private manualStop = false;
  private authFailed = false;
  private registered = false;
  private sessionId: string | null = null;
  private serverVersion: string | null = null;
  private lastConnectedAt: string | null = null;
  private settings: BridgeSettings | null = null;
  private readonly seenRequests = new Map<string, number>();
  private readonly extensionVersion = chrome.runtime.getManifest().version;

  constructor(private readonly options: BridgeWebSocketClientOptions) {}

  get connectionState(): ConnectionState {
    return this.state;
  }

  async start(): Promise<void> {
    this.started = true;
    this.manualStop = false;
    this.authFailed = false;
    this.settings = await this.options.getSettings();

    if (!this.settings.enabled) {
      this.setState("disabled", "Bridge is disabled");
      return;
    }
    await this.connect();
  }

  async restart(): Promise<void> {
    this.clearTimers();
    this.manualStop = true;
    this.started = false;
    this.registered = false;
    this.authFailed = false;
    this.closeSocket();
    this.settings = null;
    await new Promise((resolve) => setTimeout(resolve, 50));
    await this.start();
  }

  stop(): void {
    this.started = false;
    this.manualStop = true;
    this.registered = false;
    this.clearTimers();
    this.closeSocket();
    this.setState("disabled", "Bridge stopped");
  }

  ensureConnected(): void {
    if (!this.started || this.manualStop || this.authFailed) return;
    if (this.state === "connected" || this.state === "connecting") return;
    void this.connect();
  }

  sendEvent(event: string, data?: unknown): void {
    if (!this.registered) return;
    this.send({
      type: "EVENT",
      event,
      timestamp: Date.now(),
      ...(data !== undefined ? { data } : {}),
    });
  }

  private async connect(): Promise<void> {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (!this.started || this.manualStop || this.authFailed) return;

    if (!this.settings) this.settings = await this.options.getSettings();
    const settings = this.settings;

    if (!settings.enabled) {
      this.setState("disabled", "Bridge is disabled");
      return;
    }
    if (!settings.token) {
      this.manualStop = true;
      this.setState("error", "Pairing token not configured. Open the extension popup.");
      return;
    }

    this.setState("connecting", `Connecting to ${settings.serverUrl}`);

    let socket: WebSocket;
    try {
      socket = new WebSocket(settings.serverUrl);
    } catch (error) {
      this.options.logger.warn("Failed to create WebSocket", {
        reason: error instanceof Error ? error.message : String(error),
      });
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    socket.onopen = () => this.handleOpen(socket);
    socket.onmessage = (event: MessageEvent) => this.handleMessage(socket, event.data);
    socket.onerror = () => {
      this.options.logger.warn("WebSocket error", { state: this.state });
    };
    socket.onclose = (event: CloseEvent) => this.handleClose(socket, event);
  }

  private handleOpen(socket: WebSocket): void {
    if (socket !== this.ws) return;
    this.lastPongAt = Date.now();
    this.registrationTimer = setTimeout(() => {
      if (this.registered) return;
      this.options.logger.warn("Registration timed out");
      this.setState("error", "Server did not acknowledge registration");
      this.forceReconnect();
    }, REGISTRATION_TIMEOUT_MS);

    const token = this.settings?.token ?? "";
    this.send({
      type: "REGISTER",
      clientId: EXTENSION_CLIENT_ID,
      version: this.extensionVersion,
      protocolVersion: PROTOCOL_VERSION,
      token,
    });
  }

  private handleMessage(socket: WebSocket, raw: unknown): void {
    if (socket !== this.ws) return;
    try {
      this.processServerMessage(raw);
    } catch (error) {
      this.options.logger.error("Failed to process server message", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private processServerMessage(raw: unknown): void {
    if (typeof raw !== "string") {
      this.options.logger.warn("Ignoring non-text WebSocket frame");
      return;
    }
    if (!withinSizeLimit(raw)) {
      this.options.logger.warn("Ignoring oversized WebSocket frame", { bytes: raw.length });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.options.logger.warn("Ignoring malformed JSON frame");
      return;
    }

    const result = parseServerMessage(parsed);
    if (!result.ok || !result.value) {
      this.options.logger.warn("Ignoring invalid server message", { error: result.error });
      return;
    }

    const message = result.value;
    switch (message.type) {
      case "REGISTER_ACK":
        this.handleRegisterAck(message.success, message.sessionId, message.serverVersion, message.error);
        break;
      case "PING":
        this.send({
          type: "PONG",
          ...(message.id !== undefined ? { id: message.id } : {}),
          timestamp: Date.now(),
        });
        break;
      case "PONG":
        this.lastPongAt = Date.now();
        break;
      case "REQUEST":
        void this.handleRequest(message);
        break;
    }
  }

  private handleRegisterAck(
    success: boolean,
    sessionId: string | undefined,
    serverVersion: string,
    error: { code: string; message: string } | undefined,
  ): void {
    if (success) {
      if (this.registrationTimer) {
        clearTimeout(this.registrationTimer);
        this.registrationTimer = null;
      }
      this.registered = true;
      this.reconnectAttempts = 0;
      this.sessionId = sessionId ?? null;
      this.serverVersion = serverVersion;
      this.lastConnectedAt = new Date().toISOString();
      this.startHeartbeat();
      this.setState("connected", "Connected to local bridge server");
      return;
    }

    this.authFailed = true;
    this.registered = false;
    this.clearTimers();
    const code = error?.code ?? "UNAUTHORIZED";
    this.setState(
      code === "UNAUTHORIZED" ? "unauthorized" : "error",
      error?.message ?? "Server rejected registration",
    );
    this.forceReconnect();
  }

  private async handleRequest(message: RequestMessage): Promise<void> {
    if (!this.registered) return;
    const now = Date.now();

    if (this.seenRequests.has(message.requestId)) {
      this.options.logger.warn("Duplicate request ignored", { requestId: message.requestId });
      return;
    }
    this.seenRequests.set(message.requestId, now);
    this.pruneSeenRequests(now);

    try {
      const result = await this.options.onRequest(message);
      this.send({
        type: "RESPONSE",
        requestId: message.requestId,
        success: result.success,
        ...(result.data !== undefined ? { data: result.data } : {}),
        ...(result.error !== undefined ? { error: result.error } : {}),
        ...(result.durationMs !== undefined ? { durationMs: result.durationMs } : {}),
        ...(result.cached !== undefined ? { cached: result.cached } : {}),
      });
    } catch (error) {
      this.send({
        type: "RESPONSE",
        requestId: message.requestId,
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private pruneSeenRequests(now: number): void {
    if (this.seenRequests.size < 500) return;
    for (const [id, timestamp] of this.seenRequests) {
      if (now - timestamp > REQUEST_DEDUPE_WINDOW_MS) this.seenRequests.delete(id);
    }
  }

  private handleClose(socket: WebSocket, event: CloseEvent): void {
    if (socket !== this.ws) return;
    this.ws = null;
    this.registered = false;
    this.clearTimers();

    if (this.manualStop || this.authFailed) {
      return;
    }

    this.options.logger.warn("WebSocket closed", { code: event.code, reason: event.reason });
    this.setState("disconnected", "Connection to bridge server lost");
    this.scheduleReconnect();
  }

  private forceReconnect(): void {
    this.registered = false;
    this.closeSocket();
  }

  private closeSocket(): void {
    const socket = this.ws;
    this.ws = null;
    if (!socket) return;
    try {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    } catch {
      /* ignore */
    }
  }

  private scheduleReconnect(): void {
    if (!this.started || this.manualStop || this.authFailed || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const exponent = Math.min(this.reconnectAttempts - 1, 6);
    const base = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** exponent);
    const delay = Math.round(base + Math.random() * 300);
    this.setState("disconnected", `Reconnecting in ${delay}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (!this.registered || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastPongAt > HEARTBEAT_TIMEOUT_MS) {
        this.options.logger.warn("Heartbeat timed out; reconnecting");
        this.forceReconnect();
        return;
      }
      this.send({
        type: "PING",
        id: crypto.randomUUID(),
        timestamp: Date.now(),
      });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    if (this.registrationTimer) {
      clearTimeout(this.registrationTimer);
      this.registrationTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private send(message: Record<string, unknown>): boolean {
    const socket = this.ws;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    let text: string;
    try {
      text = JSON.stringify(message);
    } catch {
      return false;
    }
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_MESSAGE_BYTES) {
      this.options.logger.error("Refusing to send oversized message", {
        type: String(message.type),
        bytes,
      });
      return false;
    }
    try {
      socket.send(text);
      return true;
    } catch (error) {
      this.options.logger.warn("WebSocket send failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private setState(state: ConnectionState, message: string): void {
    this.state = state;
    this.options.onStatus(
      makeStatus({
        state,
        message,
        serverVersion: this.serverVersion,
        sessionId: this.sessionId,
        lastConnectedAt: this.lastConnectedAt,
        reconnectAttempts: this.reconnectAttempts,
      }),
    );
  }
}
