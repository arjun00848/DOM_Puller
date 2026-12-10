import type { AccessibilityNode, AccessibilityTree } from "@bridge/shared";
import {
  accessibleName,
  isVisible,
  normalizeWhitespace,
  stableSelector,
  truncate,
} from "./dom-utils.js";

const IMPLICIT_ROLES: Record<string, string> = {
  A: "link",
  BUTTON: "button",
  H1: "heading",
  H2: "heading",
  H3: "heading",
  H4: "heading",
  H5: "heading",
  H6: "heading",
  IMG: "img",
  NAV: "navigation",
  MAIN: "main",
  HEADER: "banner",
  FOOTER: "contentinfo",
  ASIDE: "complementary",
  ARTICLE: "article",
  FORM: "form",
  TABLE: "table",
  THEAD: "rowgroup",
  TBODY: "rowgroup",
  TFOOT: "rowgroup",
  TR: "row",
  TD: "cell",
  TH: "columnheader",
  UL: "list",
  OL: "list",
  LI: "listitem",
  DIALOG: "dialog",
  DETAILS: "group",
  SUMMARY: "button",
  PROGRESS: "progressbar",
  SELECT: "combobox",
  TEXTAREA: "textbox",
  OPTGROUP: "group",
  OPTION: "option",
  HR: "separator",
};

const INPUT_ROLES: Record<string, string> = {
  text: "textbox",
  search: "searchbox",
  email: "textbox",
  tel: "textbox",
  url: "textbox",
  password: "textbox",
  number: "spinbutton",
  checkbox: "checkbox",
  radio: "radio",
  range: "slider",
  button: "button",
  submit: "button",
  reset: "button",
  image: "button",
  color: "colorwell",
};

const INTERACTIVE_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "SUMMARY",
  "DETAILS",
]);

function implicitRole(el: Element): string | null {
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    return INPUT_ROLES[type] ?? "textbox";
  }
  if (el.tagName === "A" && !el.hasAttribute("href")) return null;
  return IMPLICIT_ROLES[el.tagName] ?? null;
}

function explicitRole(el: Element): string | null {
  const role = el.getAttribute("role");
  if (!role) return null;
  const first = role.trim().split(/\s+/)[0];
  return first ? first : null;
}

function headingLevel(el: Element): number | undefined {
  const match = /^H([1-6])$/.exec(el.tagName);
  if (match?.[1]) return Number(match[1]);
  const ariaLevel = el.getAttribute("aria-level");
  if (ariaLevel) {
    const parsed = Number(ariaLevel);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 6) return parsed;
  }
  return undefined;
}

function elementChildren(el: Element): Element[] {
  const result: Element[] = [];
  const shadow = el.shadowRoot;
  if (shadow) {
    for (const child of Array.from(shadow.children)) result.push(child);
  }
  if (el.tagName === "IFRAME") {
    try {
      const doc = (el as HTMLIFrameElement).contentDocument;
      if (doc?.body) result.push(doc.body);
    } catch {
      /* cross-origin */
    }
  }
  for (const child of Array.from(el.children)) result.push(child);
  return result;
}

interface BuildContext {
  nodeCount: number;
  maxNodes: number;
  maxDepth: number;
  truncated: boolean;
}

function buildNode(el: Element, depth: number, ctx: BuildContext): AccessibilityNode[] {
  if (ctx.nodeCount >= ctx.maxNodes) {
    ctx.truncated = true;
    return [];
  }
  if (!isVisible(el)) return [];

  const role = explicitRole(el) ?? implicitRole(el);
  const tag = el.tagName.toLowerCase();
  const isHeading = role === "heading";
  const interactive = INTERACTIVE_TAGS.has(el.tagName);
  const name = role ? truncate(accessibleName(el, 200), 200) : "";

  const included = role !== null && (role !== "list" || name !== "");
  const collectChildren = depth < ctx.maxDepth;
  const childNodes: AccessibilityNode[] = [];

  if (collectChildren) {
    for (const child of elementChildren(el)) {
      const produced = buildNode(child, depth + 1, ctx);
      childNodes.push(...produced);
      if (ctx.truncated) break;
    }
  } else if (el.children.length > 0 || el.shadowRoot) {
    ctx.truncated = true;
  }

  if (!included) return childNodes;

  ctx.nodeCount += 1;
  const node: AccessibilityNode = {
    role: role ?? "generic",
    name: normalizeWhitespace(name),
    tag,
    selector: stableSelector(el),
    children: childNodes,
  };

  if (isHeading) {
    const level = headingLevel(el);
    if (level) node.level = level;
  }

  if (el instanceof HTMLInputElement) {
    if (el.disabled) node.disabled = true;
    if (el.type === "checkbox" || el.type === "radio") {
      if (el.indeterminate) {
        node.checked = undefined;
      } else {
        node.checked = el.checked;
      }
    }
  }
  if (el instanceof HTMLButtonElement && el.disabled) node.disabled = true;
  if (el instanceof HTMLSelectElement && el.disabled) node.disabled = true;

  const ariaDisabled = el.getAttribute("aria-disabled");
  if (ariaDisabled === "true") node.disabled = true;
  const ariaChecked = el.getAttribute("aria-checked");
  if (ariaChecked === "true") node.checked = true;
  if (ariaChecked === "false") node.checked = false;
  const ariaExpanded = el.getAttribute("aria-expanded");
  if (ariaExpanded === "true") node.expanded = true;
  if (ariaExpanded === "false") node.expanded = false;

  void interactive;
  return [node];
}

export function extractAccessibilityTree(
  doc: Document,
  options: { maxDepth?: number; maxNodes?: number } = {},
): AccessibilityTree {
  const ctx: BuildContext = {
    nodeCount: 0,
    maxNodes: options.maxNodes ?? 1_500,
    maxDepth: options.maxDepth ?? 25,
    truncated: false,
  };

  const rootElement = doc.body;
  if (!rootElement) {
    return { root: null, nodeCount: 0, truncated: false };
  }

  const nodes = buildNode(rootElement, 0, ctx);
  const root = nodes[0] ?? null;
  return { root, nodeCount: ctx.nodeCount, truncated: ctx.truncated };
}
