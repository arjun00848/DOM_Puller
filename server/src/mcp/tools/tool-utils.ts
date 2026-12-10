import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ActiveTabResult, ExtractionOptions } from "@bridge/shared";
import { BridgeError } from "../../shared/errors.js";
import type { RequestRouter } from "../../websocket/request-router.js";
import type { RecentEvent } from "../../websocket/websocket-server.js";

export const tabIdShape = z
  .number()
  .int()
  .nonnegative()
  .optional()
  .describe("Target Chrome tab id. Omit to use the currently active tab.");

export const extractionOptionsShape = {
  includeHidden: z.boolean().optional().describe("Include visually hidden elements (default false)."),
  includeNavigation: z.boolean().optional().describe("Include nav elements (default true)."),
  includeFooter: z.boolean().optional().describe("Include footer elements (default false)."),
  includeImages: z.boolean().optional().describe("Include images (default true)."),
  includeLinks: z.boolean().optional().describe("Include links (default true)."),
  includeForms: z.boolean().optional().describe("Include form field labels; values are never read (default true)."),
  maxTextLength: z.number().int().min(16).max(100_000).optional().describe("Truncate each text field."),
  maxElements: z.number().int().min(1).max(10_000).optional().describe("Per-collection element cap."),
  mainContentOnly: z.boolean().optional().describe("Restrict extraction to the detected main content region."),
  maxDepth: z.number().int().min(1).max(100).optional().describe("Max depth for accessibility/tree scans."),
};

export const optionsSchema = z.object(extractionOptionsShape).optional();

export const targetShape = {
  selector: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("CSS selector for the element. Combine with text to narrow matches."),
  text: z
    .string()
    .min(1)
    .max(2_000)
    .optional()
    .describe("Visible text or accessible name to match (e.g. a button label or message text)."),
  exact: z
    .boolean()
    .optional()
    .describe("Require an exact normalized text match instead of a substring match (default false)."),
  role: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe('Restrict to a logical role, e.g. "button", "link", "menuitem", "textbox".'),
  tag: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe('Restrict to a tag name, e.g. "button", "a", "div".'),
  index: z
    .number()
    .int()
    .min(0)
    .max(999)
    .optional()
    .describe("Which match to use when several qualify (0 = best match, default 0)."),
  includeHidden: z
    .boolean()
    .optional()
    .describe("Consider visually hidden elements (default false)."),
};

export interface TargetToolArgs {
  selector?: string;
  text?: string;
  exact?: boolean;
  role?: string;
  tag?: string;
  index?: number;
  includeHidden?: boolean;
}

export interface ClickToolArgs extends TargetToolArgs {
  tabId?: number;
  button?: "left" | "right" | "middle";
  clickCount?: number;
  snapshot?: boolean;
  options?: ExtractionOptions;
}

export interface TypeTextToolArgs extends TargetToolArgs {
  tabId?: number;
  text: string;
  clear?: boolean;
  submit?: boolean;
  snapshot?: boolean;
  options?: ExtractionOptions;
}

export interface PressKeyToolArgs extends TargetToolArgs {
  tabId?: number;
  key: string;
  modifiers?: Array<"Alt" | "Control" | "Meta" | "Shift">;
  snapshot?: boolean;
  options?: ExtractionOptions;
}

export interface ScrollToolArgs {
  tabId?: number;
  selector?: string;
  text?: string;
  exact?: boolean;
  role?: string;
  tag?: string;
  index?: number;
  includeHidden?: boolean;
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  to?: "top" | "bottom";
  behavior?: "auto" | "smooth";
  snapshot?: boolean;
  options?: ExtractionOptions;
}

/**
 * Builds the wire `target` locator from flat tool args and enforces that at
 * least one of selector/text is present.
 */
export function buildTarget(args: TargetToolArgs): Record<string, unknown> {
  const hasSelector = typeof args.selector === "string" && args.selector.length > 0;
  const hasText = typeof args.text === "string" && args.text.length > 0;
  if (!hasSelector && !hasText) {
    throw new BridgeError(
      "VALIDATION_ERROR",
      "Provide at least one of 'selector' or 'text' to locate the element.",
    );
  }
  const target: Record<string, unknown> = {};
  if (hasSelector) target["selector"] = args.selector;
  if (hasText) target["text"] = args.text;
  if (args.exact !== undefined) target["exact"] = args.exact;
  if (args.role !== undefined) target["role"] = args.role;
  if (args.tag !== undefined) target["tag"] = args.tag;
  if (args.index !== undefined) target["index"] = args.index;
  if (args.includeHidden !== undefined) target["includeHidden"] = args.includeHidden;
  return target;
}

export interface ExtractionToolArgs {
  tabId?: number;
  options?: ExtractionOptions;
}

export interface SearchToolArgs extends ExtractionToolArgs {
  query: string;
  caseSensitive?: boolean;
  maxResults?: number;
}

export interface AccessibilityToolArgs {
  tabId?: number;
  maxDepth?: number;
  maxNodes?: number;
}

export interface ToolSuccess {
  data: unknown;
  tab?: unknown;
  requestId?: string;
  durationMs?: number;
  cached?: boolean;
  extra?: Record<string, unknown>;
}

export interface ToolErrorEnvelope {
  success: false;
  tool: string;
  timestamp: string;
  error: { code: string; message: string; details?: unknown };
}

export function isPageContentEmpty(content: unknown): boolean {
  if (!content || typeof content !== "object") return true;
  const record = content as Record<string, unknown>;
  const collections = [
    "headings",
    "paragraphs",
    "links",
    "images",
    "tables",
    "lists",
    "forms",
    "buttons",
    "breadcrumbs",
  ];
  for (const key of collections) {
    const value = record[key];
    if (Array.isArray(value) && value.length > 0) return false;
  }
  const mainText = record["mainContentText"];
  return typeof mainText !== "string" || mainText.trim().length === 0;
}

export async function resolveTarget(
  router: RequestRouter,
  tabId?: number,
): Promise<{ tabId: number; tab: unknown }> {
  if (typeof tabId === "number") {
    return { tabId, tab: { tabId } };
  }
  const active = await router.request<ActiveTabResult>("GET_ACTIVE_TAB");
  return { tabId: active.data.tabId, tab: active.data };
}

export function toolResponse(
  tool: string,
  result: ToolSuccess,
): CallToolResult {
  const envelope: Record<string, unknown> = {
    success: true,
    tool,
    timestamp: new Date().toISOString(),
  };
  if (result.tab !== undefined) envelope["tab"] = result.tab;
  envelope["data"] = result.data;
  if (result.requestId !== undefined) envelope["requestId"] = result.requestId;

  const meta: Record<string, unknown> = {};
  if (result.durationMs !== undefined) meta["durationMs"] = result.durationMs;
  if (result.cached !== undefined) meta["cached"] = result.cached;
  if (Object.keys(meta).length > 0) envelope["meta"] = meta;

  if (result.extra) Object.assign(envelope, result.extra);

  return {
    content: [{ type: "text", text: JSON.stringify(envelope, null, 2) }],
    structuredContent: envelope,
  };
}

export function toolError(tool: string, error: unknown): CallToolResult {
  const bridgeError =
    error instanceof BridgeError
      ? error
      : new BridgeError(
          "INTERNAL_ERROR",
          error instanceof Error ? error.message : String(error),
        );

  const envelope: ToolErrorEnvelope = {
    success: false,
    tool,
    timestamp: new Date().toISOString(),
    error: bridgeError.toDetail(),
  };

  return {
    content: [{ type: "text", text: JSON.stringify(envelope, null, 2) }],
    structuredContent: envelope as unknown as Record<string, unknown>,
    isError: true,
  };
}

export async function runTool(
  tool: string,
  fn: () => Promise<ToolSuccess>,
): Promise<CallToolResult> {
  try {
    return toolResponse(tool, await fn());
  } catch (error) {
    return toolError(tool, error);
  }
}

export interface ToolContext {
  router: RequestRouter;
  getRecentEvents: (limit?: number) => RecentEvent[];
}
