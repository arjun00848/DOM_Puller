import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AccessibilityTree,
  DomSnapshot,
  PageContent,
  SearchResult,
} from "@bridge/shared";
import { BridgeError } from "../../shared/errors.js";
import {
  isPageContentEmpty,
  resolveTarget,
  runTool,
  type AccessibilityToolArgs,
  type ExtractionToolArgs,
  type SearchToolArgs,
  type ToolContext,
} from "./tool-utils.js";

export interface DomTools {
  getPageContent(args: ExtractionToolArgs): Promise<CallToolResult>;
  getDomSnapshot(args: ExtractionToolArgs): Promise<CallToolResult>;
  refreshPageSnapshot(args: ExtractionToolArgs): Promise<CallToolResult>;
  searchPage(args: SearchToolArgs): Promise<CallToolResult>;
  getAccessibilityTree(args: AccessibilityToolArgs): Promise<CallToolResult>;
}

export function createDomTools(ctx: ToolContext): DomTools {
  return {
    async getPageContent(args): Promise<CallToolResult> {
      return runTool("browser.get_page_content", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<PageContent>("EXTRACT_PAGE_CONTENT", {
          tabId: target.tabId,
          ...(args.options ? { options: args.options } : {}),
        });
        if (isPageContentEmpty(envelope.data)) {
          throw new BridgeError(
            "EMPTY_PAGE_CONTENT",
            "The page produced no extractable content. It may still be rendering or be an unsupported document.",
            { tabId: target.tabId },
          );
        }
        return {
          data: envelope.data,
          tab: target.tab,
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async getDomSnapshot(args): Promise<CallToolResult> {
      return runTool("browser.get_dom_snapshot", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<DomSnapshot>("EXTRACT_DOM_SNAPSHOT", {
          tabId: target.tabId,
          ...(args.options ? { options: args.options } : {}),
        });
        const snapshot = envelope.data;
        return {
          data: snapshot,
          tab: {
            tabId: snapshot.tabId,
            url: snapshot.url,
            title: snapshot.title,
          },
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async refreshPageSnapshot(args): Promise<CallToolResult> {
      return runTool("browser.refresh_page_snapshot", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<DomSnapshot>("REFRESH_PAGE_SNAPSHOT", {
          tabId: target.tabId,
          forceRefresh: true,
          ...(args.options ? { options: args.options } : {}),
        });
        const snapshot = envelope.data;
        return {
          data: snapshot,
          tab: {
            tabId: snapshot.tabId,
            url: snapshot.url,
            title: snapshot.title,
          },
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async searchPage(args): Promise<CallToolResult> {
      return runTool("browser.search_page", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<SearchResult>("SEARCH_PAGE", {
          tabId: target.tabId,
          query: args.query,
          ...(args.caseSensitive !== undefined ? { caseSensitive: args.caseSensitive } : {}),
          ...(args.maxResults !== undefined ? { maxResults: args.maxResults } : {}),
          ...(args.options ? { options: args.options } : {}),
        });
        return {
          data: envelope.data,
          tab: target.tab,
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async getAccessibilityTree(args): Promise<CallToolResult> {
      return runTool("browser.get_accessibility_tree", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<AccessibilityTree>("GET_ACCESSIBILITY_TREE", {
          tabId: target.tabId,
          ...(args.maxDepth !== undefined ? { maxDepth: args.maxDepth } : {}),
          ...(args.maxNodes !== undefined ? { maxNodes: args.maxNodes } : {}),
        });
        return {
          data: envelope.data,
          tab: target.tab,
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },
  };
}
