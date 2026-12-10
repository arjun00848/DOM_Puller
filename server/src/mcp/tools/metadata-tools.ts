import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { PageMetadata } from "@bridge/shared";
import { resolveTarget, runTool, type ExtractionToolArgs, type ToolContext } from "./tool-utils.js";

export interface MetadataTools {
  extractMetadata(args: ExtractionToolArgs): Promise<CallToolResult>;
}

export function createMetadataTools(ctx: ToolContext): MetadataTools {
  return {
    async extractMetadata(args: ExtractionToolArgs): Promise<CallToolResult> {
      return runTool("browser.extract_metadata", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request<PageMetadata>("EXTRACT_METADATA", {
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
