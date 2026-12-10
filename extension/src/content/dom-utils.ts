import type { ElementRef } from "@bridge/shared";
import { MAX_DOM_PATH_DEPTH, MAX_SELECTOR_LENGTH } from "@bridge/shared";

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "META",
  "LINK",
  "HEAD",
  "TITLE",
  "BASE",
]);

const INVISIBLE_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);

export function getWindow(el: Element): Window | null {
  return el.ownerDocument?.defaultView ?? null;
}

export function getComputedStyleSafe(el: Element): CSSStyleDeclaration | null {
  const win = getWindow(el);
  if (!win) return null;
  try {
    return win.getComputedStyle(el);
  } catch {
    return null;
  }
}

/** Only style + attribute based; intentionally avoids layout APIs so it behaves on jsdom too. */
export function isVisible(el: Element): boolean {
  if (INVISIBLE_TAGS.has(el.tagName)) return false;
  if (el.closest("[hidden]")) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;

  let current: Element | null = el;
  let depth = 0;
  while (current && current.nodeType === 1 && depth < 64) {
    if (current.hasAttribute("hidden")) return false;
    if (current.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyleSafe(current);
    if (style) {
      const display = style.display;
      const visibility = style.visibility;
      const opacity = style.opacity;
      if (display === "none") return false;
      if (visibility === "hidden" || visibility === "collapse") return false;
      if (opacity !== "" && Number(opacity) === 0) return false;
      if (current === el && style.contentVisibility === "hidden") return false;
    }
    current = current.parentElement;
    depth += 1;
  }
  return true;
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 1))}\u2026`;
}

export function truncateNodeText(value: string, maxLength: number): string {
  return truncate(normalizeWhitespace(value), maxLength);
}

export interface TextOptions {
  includeHidden?: boolean;
  maxLength: number;
  nodeBudget?: number;
}

/**
 * Extracts rendered text from a subtree while skipping script/style and
 * (optionally) hidden elements. Bounded by a node budget.
 */
export function visibleText(root: Node, options: TextOptions): string {
  const includeHidden = options.includeHidden ?? false;
  const maxLength = options.maxLength;
  const budget = { remaining: options.nodeBudget ?? 6_000 };
  let out = "";

  const walk = (node: Node): void => {
    if (out.length >= maxLength || budget.remaining <= 0) return;
    budget.remaining -= 1;

    if (node.nodeType === 3) {
      out += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    if (SKIP_TAGS.has(el.tagName)) return;
    if (!includeHidden && el !== root && !isVisible(el)) return;

    const shadow = el.shadowRoot;
    if (shadow) {
      for (const child of Array.from(shadow.childNodes)) walk(child);
    }
    for (const child of Array.from(el.childNodes)) walk(child);
  };

  walk(root);
  return truncateNodeText(out, maxLength);
}

export function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

function escapeAttributeValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isUniqueSelector(doc: Document, selector: string, el: Element): boolean {
  try {
    const matches = doc.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === el;
  } catch {
    return false;
  }
}

function buildSelectorSegment(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const parent = el.parentElement;
  if (!parent) return tag;
  const siblings = Array.from(parent.children).filter(
    (child) => child.tagName === el.tagName,
  );
  if (siblings.length <= 1) return tag;
  const index = siblings.indexOf(el) + 1;
  return `${tag}:nth-of-type(${index})`;
}

/** Builds a best-effort, reasonably stable selector. Returns null if none is meaningful. */
export function stableSelector(el: Element): string | null {
  const doc = el.ownerDocument;
  if (!doc) return null;

  if (el.id) {
    const selector = `#${cssEscape(el.id)}`;
    if (isUniqueSelector(doc, selector, el)) return selector;
  }

  for (const attr of ["data-testid", "data-test", "data-test-id", "data-qa", "data-cy"]) {
    const value = el.getAttribute(attr);
    if (value && value.length <= 120) {
      const selector = `${el.tagName.toLowerCase()}[${attr}="${escapeAttributeValue(value)}"]`;
      if (isUniqueSelector(doc, selector, el)) return selector;
    }
  }

  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel && ariaLabel.length <= 80) {
    const selector = `${el.tagName.toLowerCase()}[aria-label="${escapeAttributeValue(ariaLabel)}"]`;
    if (isUniqueSelector(doc, selector, el)) return selector;
  }

  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;
  while (current && current.nodeType === 1 && depth < MAX_DOM_PATH_DEPTH) {
    if (current === doc.body || current === doc.documentElement) break;
    if (current.id) {
      const idSelector = `#${cssEscape(current.id)}`;
      if (isUniqueSelector(doc, idSelector, current)) {
        segments.unshift(idSelector);
        const selector = segments.join(" > ");
        return selector.length <= MAX_SELECTOR_LENGTH ? selector : null;
      }
    }
    segments.unshift(buildSelectorSegment(current));
    current = current.parentElement;
    depth += 1;
  }

  if (segments.length === 0) return null;
  const selector = segments.join(" > ");
  return selector.length <= MAX_SELECTOR_LENGTH ? selector : null;
}

/** Structural path from document root, independent of ids/classes. */
export function domPath(el: Element, maxDepth = MAX_DOM_PATH_DEPTH): string {
  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;
  while (current && current.nodeType === 1 && depth < maxDepth) {
    let segment = current.tagName.toLowerCase();
    const parent: Element | null = current.parentElement;
    if (parent) {
      const index = Array.from(parent.children).indexOf(current) + 1;
      segment += `:nth-child(${index})`;
    }
    segments.unshift(segment);
    current = parent;
    depth += 1;
  }
  return segments.join(" > ");
}

export function accessibleName(el: Element, maxLength = 300): string {
  const doc = el.ownerDocument;

  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel && ariaLabel.trim()) return truncateNodeText(ariaLabel, maxLength);

  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy && doc) {
    const parts: string[] = [];
    for (const id of labelledBy.split(/\s+/)) {
      if (!id) continue;
      const target = doc.getElementById(id);
      if (target) parts.push(visibleText(target, { maxLength, nodeBudget: 400 }));
    }
    const joined = normalizeWhitespace(parts.join(" "));
    if (joined) return truncate(joined, maxLength);
  }

  if (el.tagName === "IMG") {
    const alt = el.getAttribute("alt");
    if (alt && alt.trim()) return truncateNodeText(alt, maxLength);
  }

  if (el instanceof HTMLInputElement) {
    const label = labelForControl(el, maxLength);
    if (label) return label;
    const value = el.getAttribute("value");
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (value && ["button", "submit", "reset"].includes(type)) {
      return truncateNodeText(value, maxLength);
    }
    const placeholder = el.getAttribute("placeholder");
    if (placeholder && placeholder.trim()) return truncateNodeText(placeholder, maxLength);
  }

  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const label = labelForControl(el, maxLength);
    if (label) return label;
  }

  const title = el.getAttribute("title");
  if (title && title.trim()) return truncateNodeText(title, maxLength);

  const text = visibleText(el, { maxLength, nodeBudget: 800 });
  return truncate(text, maxLength);
}

export function labelForControl(el: Element, maxLength = 300): string | null {
  const doc = el.ownerDocument;
  if (!doc) return null;

  const id = el.getAttribute("id");
  if (id) {
    const escaped = cssEscape(id);
    const explicit = doc.querySelector(`label[for="${escapeAttributeValue(id)}"]`);
    void escaped;
    if (explicit) {
      const text = visibleText(explicit, { maxLength, nodeBudget: 300 });
      if (text) return text;
    }
  }

  const wrapping = el.closest("label");
  if (wrapping) {
    const text = visibleText(wrapping, { maxLength, nodeBudget: 400 });
    if (text) return text;
  }

  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel && ariaLabel.trim()) return truncateNodeText(ariaLabel, maxLength);

  return null;
}

export function elementRef(
  el: Element,
  type: string,
  options: { includeHidden?: boolean } = {},
): ElementRef {
  void options;
  return {
    type,
    tag: el.tagName.toLowerCase(),
    selector: stableSelector(el),
    path: safeDomPath(el),
    visible: isVisible(el),
  };
}

function safeDomPath(el: Element): string | null {
  try {
    return domPath(el);
  } catch {
    return null;
  }
}

export interface CollectedElements {
  elements: Element[];
  truncated: boolean;
}

/**
 * Collects elements from the document, descending into open shadow roots and
 * same-origin iframes where accessible. Bounded to protect performance.
 */
export function collectElements(root: ParentNode, limit: number): CollectedElements {
  const scanBudget = Math.max(limit * 25, 2_000);
  const elements: Element[] = [];
  const stack: Node[] = [];

  const pushChildren = (node: Node): void => {
    const children = Array.from(node.childNodes);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  };

  pushChildren(root);

  let scanned = 0;
  let truncated = false;

  while (stack.length > 0) {
    if (scanned >= scanBudget) {
      truncated = true;
      break;
    }
    const node = stack.pop();
    if (!node || node.nodeType !== 1) continue;
    const el = node as Element;
    scanned += 1;
    elements.push(el);
    if (elements.length >= limit) {
      truncated = true;
      break;
    }

    if (el.tagName === "IFRAME") {
      try {
        const iframe = el as HTMLIFrameElement;
        const iframeDoc = iframe.contentDocument;
        if (iframeDoc?.body) {
          pushChildren(iframeDoc.body);
        }
      } catch {
        /* cross-origin iframe: inaccessible */
      }
    }

    const shadow = el.shadowRoot;
    if (shadow) {
      pushChildren(shadow);
    }
    pushChildren(el);
  }

  return { elements, truncated };
}

export function absoluteUrl(href: string, base?: string): string {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

export function isExternalUrl(href: string, baseUrl: string | null): boolean {
  if (!baseUrl) return false;
  try {
    const target = new URL(href);
    const base = new URL(baseUrl);
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;
    return target.hostname !== base.hostname;
  } catch {
    return false;
  }
}

export function countNodesText(nodes: Element[], maxLength: number, includeHidden: boolean): number {
  let total = 0;
  for (const el of nodes) {
    total += visibleText(el, { maxLength, includeHidden, nodeBudget: 500 }).length;
    if (total >= maxLength) break;
  }
  return total;
}
