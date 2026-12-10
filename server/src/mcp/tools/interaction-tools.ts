import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { DomSnapshot, ExtractionOptions, InteractionResult } from "@bridge/shared";
import {
  buildTarget,
  resolveTarget,
  runTool,
  type ClickToolArgs,
  type PressKeyToolArgs,
  type ScrollToolArgs,
  type ToolContext,
  type ToolSuccess,
  type TypeTextToolArgs,
} from "./tool-utils.js";

export interface InteractionTools {
  click(args: ClickToolArgs): Promise<CallToolResult>;
  typeText(args: TypeTextToolArgs): Promise<CallToolResult>;
  pressKey(args: PressKeyToolArgs): Promise<CallToolResult>;
  scroll(args: ScrollToolArgs): Promise<CallToolResult>;
}

export function createInteractionTools(ctx: ToolContext): InteractionTools {
  async function withSnapshot(
    tabId: number,
    result: InteractionResult,
    snapshot: boolean | undefined,
    options: ExtractionOptions | undefined,
  ): Promise<ToolSuccess> {
    let data: Record<string, unknown> = { ...result } as Record<string, unknown>;
    if (snapshot) {
      const fresh = await ctx.router.request<DomSnapshot>("REFRESH_PAGE_SNAPSHOT", {
        tabId,
        forceRefresh: true,
        ...(options ? { options } : {}),
      });
      data = { ...data, snapshot: fresh.data };
    }
    return { data, tab: { tabId } };
  }

  return {
    async click(args): Promise<CallToolResult> {
      return runTool("browser.click", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const locator = buildTarget(args);
        const envelope = await ctx.router.request<InteractionResult>("CLICK_ELEMENT", {
          tabId: target.tabId,
          target: locator,
          ...(args.button ? { button: args.button } : {}),
          ...(args.clickCount ? { clickCount: args.clickCount } : {}),
        });
        return withSnapshot(target.tabId, envelope.data, args.snapshot, args.options);
      });
    },

    async typeText(args): Promise<CallToolResult> {
      return runTool("browser.type_text", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const locator = buildTarget(args);
        const envelope = await ctx.router.request<InteractionResult>("TYPE_TEXT", {
          tabId: target.tabId,
          target: locator,
          text: args.text,
          ...(args.clear !== undefined ? { clear: args.clear } : {}),
          ...(args.submit !== undefined ? { submit: args.submit } : {}),
        });
        return withSnapshot(target.tabId, envelope.data, args.snapshot, args.options);
      });
    },

    async pressKey(args): Promise<CallToolResult> {
      return runTool("browser.press_key", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const payload: Record<string, unknown> = {
          tabId: target.tabId,
          key: args.key,
        };
        if (args.selector || args.text) payload["target"] = buildTarget(args);
        if (args.modifiers && args.modifiers.length > 0) payload["modifiers"] = args.modifiers;
        const envelope = await ctx.router.request<InteractionResult>("PRESS_KEY", payload);
        return withSnapshot(target.tabId, envelope.data, args.snapshot, args.options);
      });
    },

    async scroll(args): Promise<CallToolResult> {
      return runTool("browser.scroll", async () => {
        const target = await resolveTarget(ctx.router, args.tabId);
        const payload: Record<string, unknown> = { tabId: target.tabId };
        if (args.selector || args.text) payload["target"] = buildTarget(args);
        if (args.direction) payload["direction"] = args.direction;
        if (args.amount !== undefined) payload["amount"] = args.amount;
        if (args.to) payload["to"] = args.to;
        if (args.behavior) payload["behavior"] = args.behavior;
        const envelope = await ctx.router.request<InteractionResult>("SCROLL_PAGE", payload);
        return withSnapshot(target.tabId, envelope.data, args.snapshot, args.options);
      });
    },
  };
}
