import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  SERVER_NAME,
  SERVER_VERSION,
} from "@bridge/shared";
import { z } from "zod";
import { createBrowserTools } from "./tools/browser-tools.js";
import { createDomTools } from "./tools/dom-tools.js";
import { createExtractionTools } from "./tools/extraction-tools.js";
import { createMetadataTools } from "./tools/metadata-tools.js";
import { createInteractionTools } from "./tools/interaction-tools.js";
import {
  optionsSchema,
  tabIdShape,
  targetShape,
  type AccessibilityToolArgs,
  type ClickToolArgs,
  type ExtractionToolArgs,
  type PressKeyToolArgs,
  type ScrollToolArgs,
  type SearchToolArgs,
  type ToolContext,
  type TypeTextToolArgs,
} from "./tools/tool-utils.js";

export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const browser = createBrowserTools(ctx);
  const dom = createDomTools(ctx);
  const extraction = createExtractionTools(ctx);
  const metadata = createMetadataTools(ctx);
  const interaction = createInteractionTools(ctx);

  server.registerTool(
    "browser.get_active_tab",
    {
      title: "Get active tab",
      description:
        "Return the currently active Chrome tab: id, URL, title, domain, favicon, visibility/scroll state and whether the content script is available. Read-only.",
      inputSchema: {},
    },
    async () => browser.getActiveTab(),
  );

  server.registerTool(
    "browser.list_tabs",
    {
      title: "List tabs",
      description:
        "List accessible Chrome tabs (all windows) with basic metadata and a restricted flag for chrome:// and other protected pages. Read-only.",
      inputSchema: {},
    },
    async () => browser.listTabs(),
  );

  server.registerTool(
    "browser.get_page_content",
    {
      title: "Get page content",
      description:
        "Extract normalized rendered content (headings, paragraphs, links, images, tables, lists, forms labels, buttons, breadcrumbs, metadata) from a tab. Never returns raw HTML, passwords, or field values.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => dom.getPageContent(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.get_dom_snapshot",
    {
      title: "Get DOM snapshot",
      description:
        "Return a normalized snapshot of the rendered page: tab/url/title, viewport, page version, and structured content. Uses a short-lived cache unless the page changed.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => dom.getDomSnapshot(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.refresh_page_snapshot",
    {
      title: "Refresh page snapshot",
      description:
        "Force a fresh extraction of the page instead of returning cached data. Use after dynamic content updates.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => dom.refreshPageSnapshot(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.extract_headings",
    {
      title: "Extract headings",
      description: "Extract H1-H6 headings with level, text, id and stable selector/path.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => extraction.extractHeadings(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.extract_links",
    {
      title: "Extract links",
      description: "Extract links with text, absolute URL, rel/target and external flag.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => extraction.extractLinks(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.extract_tables",
    {
      title: "Extract tables",
      description: "Extract tables into structured JSON with captions, headers and rows.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => extraction.extractTables(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.extract_images",
    {
      title: "Extract images",
      description: "Extract image URLs, alt text, dimensions and loading attributes.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => extraction.extractImages(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.extract_metadata",
    {
      title: "Extract metadata",
      description:
        "Extract page metadata: description, keywords, author, canonical URL, favicon, Open Graph, Twitter cards, and JSON-LD structured data.",
      inputSchema: {
        tabId: tabIdShape,
        options: optionsSchema,
      },
    },
    async (args) => metadata.extractMetadata(args as ExtractionToolArgs),
  );

  server.registerTool(
    "browser.search_page",
    {
      title: "Search page",
      description:
        "Search the rendered text of a tab for a query and return matching snippets with selectors and DOM paths. Case-insensitive by default.",
      inputSchema: {
        tabId: tabIdShape,
        query: z.string().min(1).max(1_000).describe("Text to search for."),
        caseSensitive: z.boolean().optional().describe("Match case exactly (default false)."),
        maxResults: z.number().int().min(1).max(200).optional().describe("Maximum matches (default 50)."),
        options: optionsSchema,
      },
    },
    async (args) => dom.searchPage(args as SearchToolArgs),
  );

  server.registerTool(
    "browser.get_selected_text",
    {
      title: "Get selected text",
      description: "Return the text currently selected by the user in the tab, if any.",
      inputSchema: {
        tabId: tabIdShape,
      },
    },
    async (args) => browser.getSelectedText(args as { tabId?: number }),
  );

  server.registerTool(
    "browser.get_accessibility_tree",
    {
      title: "Get accessibility tree",
      description:
        "Return a simplified semantic tree of accessible elements (roles, names, headings, states, selectors). Bounded by depth and node limits.",
      inputSchema: {
        tabId: tabIdShape,
        maxDepth: z.number().int().min(1).max(100).optional().describe("Maximum tree depth (default 25)."),
        maxNodes: z.number().int().min(1).max(5_000).optional().describe("Maximum nodes (default 1500)."),
      },
    },
    async (args) => dom.getAccessibilityTree(args as AccessibilityToolArgs),
  );

  server.registerTool(
    "browser.get_connection_status",
    {
      title: "Get connection status",
      description:
        "Report whether a Chrome extension is connected to the local bridge, extension/protocol versions, pending request count, and recent browser events.",
      inputSchema: {},
    },
    async () => browser.getConnectionStatus(),
  );

  server.registerTool(
    "browser.click",
    {
      title: "Click element",
      description:
        "Click a button, link, menu item, or message located by visible text and/or a CSS selector. Requires write mode (BRIDGE_ALLOW_WRITE=true). Returns the element that was clicked; set snapshot=true to also return the updated page snapshot.",
      inputSchema: {
        tabId: tabIdShape,
        ...targetShape,
        button: z
          .enum(["left", "right", "middle"])
          .optional()
          .describe("Mouse button to use (default left)."),
        clickCount: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe("Number of clicks (default 1; use 2 for double-click)."),
        snapshot: z
          .boolean()
          .optional()
          .describe("Return a fresh page snapshot after the click (default false)."),
        options: optionsSchema,
      },
    },
    async (args) => interaction.click(args as ClickToolArgs),
  );

  server.registerTool(
    "browser.type_text",
    {
      title: "Type text",
      description:
        "Type text into an input, textarea, or contenteditable element located by visible text and/or selector. Requires write mode. Set submit=true to press Enter afterward (e.g. to send a message). Set snapshot=true to return the updated page snapshot.",
      inputSchema: {
        tabId: tabIdShape,
        ...targetShape,
        text: z.string().max(20_000).describe("Text to enter into the element."),
        clear: z
          .boolean()
          .optional()
          .describe("Replace existing content instead of appending (default false)."),
        submit: z
          .boolean()
          .optional()
          .describe("Press Enter after typing (default false)."),
        snapshot: z
          .boolean()
          .optional()
          .describe("Return a fresh page snapshot after typing (default false)."),
        options: optionsSchema,
      },
    },
    async (args) => interaction.typeText(args as TypeTextToolArgs),
  );

  server.registerTool(
    "browser.press_key",
    {
      title: "Press key",
      description:
        "Dispatch a keyboard key (e.g. Enter, Escape, Tab, ArrowDown) to an element or the focused element. Requires write mode. Set snapshot=true to return the updated page snapshot.",
      inputSchema: {
        tabId: tabIdShape,
        ...targetShape,
        key: z
          .string()
          .min(1)
          .max(40)
          .describe('Key to press, e.g. "Enter", "Escape", "Tab", "ArrowDown", "a".'),
        modifiers: z
          .array(z.enum(["Alt", "Control", "Meta", "Shift"]))
          .max(4)
          .optional()
          .describe("Modifier keys held during the press."),
        snapshot: z
          .boolean()
          .optional()
          .describe("Return a fresh page snapshot after the key press (default false)."),
        options: optionsSchema,
      },
    },
    async (args) => interaction.pressKey(args as PressKeyToolArgs),
  );

  server.registerTool(
    "browser.scroll",
    {
      title: "Scroll page",
      description:
        "Scroll the page by a direction/amount, to the top or bottom, or bring a located element into view. Requires write mode. Set snapshot=true to return the updated page snapshot.",
      inputSchema: {
        tabId: tabIdShape,
        ...targetShape,
        direction: z
          .enum(["up", "down", "left", "right"])
          .optional()
          .describe("Direction to scroll (default down)."),
        amount: z
          .number()
          .int()
          .min(1)
          .max(100_000)
          .optional()
          .describe("Pixels to scroll (default 600)."),
        to: z.enum(["top", "bottom"]).optional().describe("Jump to the top or bottom of the page."),
        behavior: z
          .enum(["auto", "smooth"])
          .optional()
          .describe("Scroll behavior (default auto)."),
        snapshot: z
          .boolean()
          .optional()
          .describe("Return a fresh page snapshot after scrolling (default false)."),
        options: optionsSchema,
      },
    },
    async (args) => interaction.scroll(args as ScrollToolArgs),
  );

  return server;
}
