import { randomUUID } from "node:crypto";
import type { ActionName } from "@bridge/shared";
import { MAX_REQUEST_TIMEOUT_MS, MIN_REQUEST_TIMEOUT_MS } from "@bridge/shared";
import { BridgeError } from "../shared/errors.js";
import { assertActionAllowed, isWriteAction } from "../security/permissions.js";
import type { ConnectionManager } from "./connection-manager.js";
import type { Logger } from "../logger.js";

/**
 * Summarizes a write-action target for logging without recording typed text or
 * other potentially sensitive values.
 */
function summarizeTarget(payload: Record<string, unknown>): Record<string, unknown> {
  const target = payload["target"];
  if (!target || typeof target !== "object") return {};
  const record = target as Record<string, unknown>;
  const summary: Record<string, unknown> = {};
  if (typeof record["selector"] === "string") summary["selector"] = record["selector"];
  if (typeof record["text"] === "string") summary["text"] = String(record["text"]).slice(0, 120);
  if (typeof record["role"] === "string") summary["role"] = record["role"];
  if (typeof record["tag"] === "string") summary["tag"] = record["tag"];
  if (typeof record["index"] === "number") summary["index"] = record["index"];
  return summary;
}

export interface CommandEnvelope {
  requestId: string;
  data: unknown;
  durationMs?: number;
  cached?: boolean;
}

export interface RequestOptions {
  timeoutMs?: number;
  sessionId?: string;
}

function clampTimeout(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_REQUEST_TIMEOUT_MS, Math.max(MIN_REQUEST_TIMEOUT_MS, Math.floor(value)));
}

/**
 * Correlates server -> extension commands with extension responses. Supports
 * many concurrent in-flight requests via unique request ids.
 */
export class RequestRouter {
  constructor(
    private readonly connections: ConnectionManager,
    private readonly logger: Logger,
    private readonly defaultTimeoutMs: number,
    private readonly allowWrite: boolean = false,
  ) {}

  /** Whether write actions (click/type/key/scroll) are permitted. */
  get writeEnabled(): boolean {
    return this.allowWrite;
  }

  async request<T = unknown>(
    action: ActionName,
    payload: Record<string, unknown> = {},
    options: RequestOptions = {},
  ): Promise<CommandEnvelope & { data: T }> {
    assertActionAllowed(action, this.allowWrite);

    if (isWriteAction(action)) {
      this.logger.info("Write action requested", {
        action,
        tabId: typeof payload["tabId"] === "number" ? payload["tabId"] : null,
        target: summarizeTarget(payload),
      });
    }

    const connection = options.sessionId
      ? this.connections.getConnection(options.sessionId)
      : this.connections.getPrimary();

    if (!connection || connection.socket.readyState !== 1) {
      throw new BridgeError(
        "EXTENSION_NOT_CONNECTED",
        "No Chrome extension is connected. Load the extension and verify the pairing token.",
      );
    }

    const requestId = `req_${randomUUID()}`;
    const timeoutMs = clampTimeout(options.timeoutMs, this.defaultTimeoutMs);
    const started = Date.now();

    const responsePromise = this.connections.expectResponse(
      requestId,
      connection.sessionId,
      action,
      timeoutMs,
    );

    const sent = this.connections.send(connection.sessionId, {
      type: "REQUEST",
      requestId,
      action,
      payload,
      timeoutMs,
    });

    if (!sent) {
      this.connections.cancelPending(
        requestId,
        new BridgeError("EXTENSION_NOT_CONNECTED", "Failed to deliver request to extension"),
      );
      throw new BridgeError("EXTENSION_NOT_CONNECTED", "Failed to deliver request to extension");
    }

    this.logger.debug("Sent request to extension", {
      requestId,
      action,
      sessionId: connection.sessionId,
      timeoutMs,
    });

    const response = await responsePromise;

    if (isWriteAction(action)) {
      this.logger.info("Write action completed", {
        action,
        success: response.success,
        durationMs: response.durationMs,
        ...(response.error ? { errorCode: response.error.code } : {}),
      });
    }

    if (!response.success) {
      const error = response.error;
      throw new BridgeError(
        error?.code ?? "EXTRACTION_FAILED",
        error?.message ?? "Extension reported a failure",
        error?.details,
      );
    }

    this.logger.debug("Extension responded", {
      requestId,
      action,
      durationMs: response.durationMs ?? Date.now() - started,
      cached: response.cached ?? false,
    });

    return {
      requestId,
      data: response.data as T,
      ...(response.durationMs !== undefined ? { durationMs: response.durationMs } : {}),
      ...(response.cached !== undefined ? { cached: response.cached } : {}),
    };
  }

  status() {
    return this.connections.status();
  }
}
