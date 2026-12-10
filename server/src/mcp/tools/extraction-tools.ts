import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ActionName } from "@bridge/shared";
import { resolveTarget, runTool, type ExtractionToolArgs, type ToolContext } from "./tool-utils.js";

export interface ExtractionTools {
  extractHeadings(args: ExtractionToolArgs): Promise<CallToolResult>;
  extractLinks(args: ExtractionToolArgs): Promise<CallToolResult>;
  extractTables(args: ExtractionToolArgs): Promise<CallToolResult>;
  extractImages(args: ExtractionToolArgs): Promise<CallToolResult>;
}

export function createExtractionTools(ctx: ToolContext): ExtractionTools {
  const run = (
    toolName: string,
    action: Extract<
      ActionName,
      "EXTRACT_HEADINGS" | "EXTRACT_LINKS" | "EXTRACT_TABLES" | "EXTRACT_IMAGES"
    >,
  ) => {
    return (args: ExtractionToolArgs): Promise<CallToolResult> =>
      runTool(toolName, async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const envelope = await ctx.router.request(action, {
          tabId: target.tabId,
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
  };

  return {
    extractHeadings: run("browser.extract_headings", "EXTRACT_HEADINGS"),
    extractLinks: run("browser.extract_links", "EXTRACT_LINKS"),
    extractTables: run("browser.extract_tables", "EXTRACT_TABLES"),
    extractImages: run("browser.extract_images", "EXTRACT_IMAGES"),
  };
}
