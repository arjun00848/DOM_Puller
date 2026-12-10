import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ActiveTabResult, SelectedTextResult, TabInfo } from "@bridge/shared";
import { resolveTarget, runTool, type ToolContext } from "./tool-utils.js";

export interface BrowserTools {
  getActiveTab(): Promise<CallToolResult>;
  listTabs(): Promise<CallToolResult>;
  getConnectionStatus(): Promise<CallToolResult>;
  getSelectedText(args: { tabId?: number }): Promise<CallToolResult>;
}

export function createBrowserTools(ctx: ToolContext): BrowserTools {
  return {
    async getActiveTab(): Promise<CallToolResult> {
      return runTool("browser.get_active_tab", async () => {
        const envelope = await ctx.router.request<ActiveTabResult>("GET_ACTIVE_TAB");
        return {
          data: envelope.data,
          tab: envelope.data,
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async listTabs(): Promise<CallToolResult> {
      return runTool("browser.list_tabs", async () => {
        const envelope = await ctx.router.request<{ tabs: TabInfo[]; count: number }>("LIST_TABS");
        return {
          data: envelope.data,
          requestId: envelope.requestId,
          durationMs: envelope.durationMs,
          cached: envelope.cached,
        };
      });
    },

    async getConnectionStatus(): Promise<CallToolResult> {
      return runTool("browser.get_connection_status", async () => {
        const status = ctx.router.status();
        return {
          data: {
            ...status,
            recentEvents: ctx.getRecentEvents(10),
          },
          extra: {
            extensionConnected: status.connected,
            browserAvailable: status.connected,
          },
        };
      });
    },

    async getSelectedText(args): Promise<CallToolResult> {
      return runTool("browser.get_selected_text", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<SelectedTextResult>("GET_SELECTED_TEXT", {
          tabId: target.tabId,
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
