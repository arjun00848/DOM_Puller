import type { CommandResult, RequestMessage } from "@bridge/shared";
import {
  ACTIONS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  WRITE_ACTIONS_SET,
  type ActionName,
} from "@bridge/shared";
import { BridgeError, errorCodeOf } from "../shared/errors.js";
import type { Logger } from "../shared/logger.js";
import { isRestrictedUrl, type TabManager } from "./tab-manager.js";

export interface RequestHandlerResult {
  success: boolean;
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
  durationMs?: number;
  cached?: boolean;
}

function isKnownAction(action: string): action is ActionName {
  return (ACTIONS as readonly string[]).includes(action);
}

function clampTimeout(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_REQUEST_TIMEOUT_MS;
  return Math.min(MAX_REQUEST_TIMEOUT_MS, Math.max(1_000, Math.floor(value)));
}

export class MessageRouter {
  constructor(
    private readonly tabs: TabManager,
    private readonly logger: Logger,
  ) {}

  async handle(request: RequestMessage): Promise<RequestHandlerResult> {
    const started = Date.now();
    try {
      if (!isKnownAction(request.action)) {
        throw new BridgeError("INVALID_REQUEST", `Unknown action: ${request.action}`);
      }
      const payload = this.normalizePayload(request.payload);
      const timeoutMs = clampTimeout(payload.timeoutMs);

      switch (request.action) {
        case "LIST_TABS": {
          const tabs = await this.tabs.listTabs();
          return this.ok({ tabs, count: tabs.length }, started);
        }
        case "GET_ACTIVE_TAB": {
          const active = await this.tabs.getActiveTabWithPage();
          return this.ok(active, started);
        }
        case "GET_TAB_METADATA": {
          const tab = await this.resolveTab(payload);
          const metadata = await this.tabs.getTabMetadata(tab);
          return this.ok(metadata, started);
        }
        default: {
          const tab = await this.resolveTab(payload);
          if (isRestrictedUrl(tab.url)) {
            throw new BridgeError("RESTRICTED_URL", "Chrome does not permit reading this page", {
              url: tab.url ?? null,
            });
          }

          const isSnapshot =
            request.action === "EXTRACT_DOM_SNAPSHOT" ||
            request.action === "REFRESH_PAGE_SNAPSHOT";

          const contentAction =
            request.action === "REFRESH_PAGE_SNAPSHOT"
              ? "EXTRACT_DOM_SNAPSHOT"
              : request.action;

          const contentPayload: Record<string, unknown> = { ...payload };
          if (request.action === "REFRESH_PAGE_SNAPSHOT") contentPayload.forceRefresh = true;

          if (WRITE_ACTIONS_SET.has(request.action)) {
            this.logger.info("Executing write action", {
              action: request.action,
              tabId: tab.id,
            });
          }

          const result = await this.tabs.sendToTab<unknown>(
            tab,
            contentAction,
            contentPayload,
            timeoutMs,
          );

          if (!result.success) {
            return {
              success: false,
              error: result.error,
              durationMs: result.durationMs ?? Date.now() - started,
            };
          }

          let data = result.data;
          if (isSnapshot && data && typeof data === "object") {
            data = { tabId: tab.id ?? -1, ...(data as Record<string, unknown>) };
          }

          return {
            success: true,
            data,
            durationMs: Date.now() - started,
            ...(result.cached !== undefined ? { cached: result.cached } : {}),
          };
        }
      }
    } catch (error) {
      const { code, message } = errorCodeOf(error);
      const details = error instanceof BridgeError ? error.details : undefined;
      this.logger.warn("Request failed", {
        action: request.action,
        requestId: request.requestId,
        code,
        message,
      });
      return {
        success: false,
        error: details === undefined ? { code, message } : { code, message, details },
        durationMs: Date.now() - started,
      };
    }
  }

  private normalizePayload(payload: unknown): Record<string, unknown> {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
    return payload as Record<string, unknown>;
  }

  private async resolveTab(payload: Record<string, unknown>): Promise<chrome.tabs.Tab> {
    const rawTabId = payload.tabId;
    if (rawTabId !== undefined && rawTabId !== null) {
      if (typeof rawTabId !== "number" || !Number.isInteger(rawTabId) || rawTabId < 0) {
        throw new BridgeError("INVALID_TAB_ID", `Invalid tab id: ${String(rawTabId)}`);
      }
      const tab = await this.tabs.getTabById(rawTabId);
      if (!tab) {
        throw new BridgeError("TAB_NOT_FOUND", `No tab exists with id ${rawTabId}`, {
          tabId: rawTabId,
        });
      }
      return tab;
    }

    const active = await this.tabs.getActiveTab();
    if (!active) throw new BridgeError("NO_ACTIVE_TAB", "No active browser tab found");
    return active;
  }

  private ok(data: unknown, started: number, cached?: boolean): RequestHandlerResult {
    return {
      success: true,
      data,
      durationMs: Date.now() - started,
      ...(cached !== undefined ? { cached } : {}),
    };
  }
}

export type { CommandResult };
