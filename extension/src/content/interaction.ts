import type {
  ClickActionResult,
  ElementMatch,
  ElementRect,
  PressKeyActionResult,
  ScrollActionResult,
  TargetLocator,
  TypeActionResult,
} from "@bridge/shared";
import { BridgeError } from "../shared/errors.js";
import {
  accessibleName,
  collectElements,
  domPath,
  isVisible,
  normalizeWhitespace,
  stableSelector,
  truncate,
} from "./dom-utils.js";

const MAX_SCAN_ELEMENTS = 20_000;

const INTERACTIVE_TAGS = new Set([
  "BUTTON",
  "A",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "SUMMARY",
  "LABEL",
  "OPTION",
]);

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
  "textbox",
  "searchbox",
  "combobox",
  "treeitem",
]);

export interface ResolvedTarget {
  element: Element;
  match: ElementMatch;
}

function roleOf(el: Element): string | null {
  const explicit = el.getAttribute("role");
  if (explicit && explicit.trim()) return explicit.trim().toLowerCase();

  switch (el.tagName) {
    case "BUTTON":
      return "button";
    case "A":
      return el.hasAttribute("href") ? "link" : null;
    case "TEXTAREA":
      return "textbox";
    case "SELECT":
      return "combobox";
    case "SUMMARY":
      return "button";
    case "INPUT": {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      if (["submit", "button", "reset", "image", "file"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "search") return "searchbox";
      if (type === "range") return "slider";
      return "textbox";
    }
    default:
      return isEditable(el) ? "textbox" : null;
  }
}

function isEditable(el: Element): boolean {
  const attr = el.getAttribute("contenteditable");
  return attr === "" || attr === "true" || (el as HTMLElement).isContentEditable === true;
}

function isInteractive(el: Element): boolean {
  if (INTERACTIVE_TAGS.has(el.tagName)) return true;
  if (isEditable(el)) return true;
  const role = el.getAttribute("role");
  return role ? INTERACTIVE_ROLES.has(role.trim().toLowerCase()) : false;
}

function depthOf(el: Element): number {
  let depth = 0;
  let current: Element | null = el;
  while (current && depth < 300) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

function safeSelector(el: Element): string | null {
  try {
    return stableSelector(el);
  } catch {
    return null;
  }
}

function safePath(el: Element): string | null {
  try {
    return domPath(el);
  } catch {
    return null;
  }
}

function safeRect(el: Element): ElementRect | null {
  try {
    const rect = el.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      centerX: rect.x + rect.width / 2,
      centerY: rect.y + rect.height / 2,
    };
  } catch {
    return null;
  }
}

function toMatch(el: Element, index: number, matchCount: number): ElementMatch {
  return {
    tag: el.tagName.toLowerCase(),
    role: roleOf(el),
    text: truncate(normalizeWhitespace(el.textContent ?? ""), 300),
    accessibleName: accessibleName(el, 300),
    selector: safeSelector(el),
    path: safePath(el),
    visible: isVisible(el),
    matchCount,
    index,
    rect: safeRect(el),
  };
}

interface ScoredCandidate {
  el: Element;
  score: number;
  exact: boolean;
}

/**
 * Resolves a single element from a locator. When a selector is supplied only
 * matching nodes are considered; otherwise the whole (shadow-piercing) tree is
 * scanned and the best text/name match is returned. `index` selects among the
 * ordered results.
 */
export function findTarget(doc: Document, locator: TargetLocator): ResolvedTarget {
  if (!locator || (!locator.selector && !locator.text)) {
    throw new BridgeError(
      "VALIDATION_ERROR",
      "A selector and/or text is required to locate an element",
    );
  }

  const includeHidden = locator.includeHidden === true;
  const needle =
    typeof locator.text === "string" && locator.text.trim().length > 0
      ? normalizeWhitespace(locator.text)
      : undefined;
  const needleLower = needle ? needle.toLowerCase() : undefined;
  const wantExact = locator.exact === true;
  const roleFilter = locator.role ? locator.role.trim().toLowerCase() : undefined;
  const tagFilter = locator.tag ? locator.tag.trim().toLowerCase() : undefined;

  const candidates: Element[] = [];
  if (locator.selector) {
    let selected: Element[];
    try {
      selected = Array.from(doc.querySelectorAll(locator.selector));
    } catch {
      throw new BridgeError("INVALID_REQUEST", `Invalid CSS selector: ${locator.selector}`);
    }
    candidates.push(...selected);
  } else {
    const collected = collectElements(doc.body ?? doc.documentElement, MAX_SCAN_ELEMENTS);
    candidates.push(...collected.elements);
  }

  const scored: ScoredCandidate[] = [];

  for (const el of candidates) {
    if (!includeHidden && !isVisible(el)) continue;
    if (roleFilter && roleOf(el) !== roleFilter) continue;
    if (tagFilter && el.tagName.toLowerCase() !== tagFilter) continue;

    let exact = false;
    if (needle && needleLower !== undefined) {
      const raw = normalizeWhitespace(el.textContent ?? "");
      const interactive = isInteractive(el);
      const name = interactive ? normalizeWhitespace(accessibleName(el, 4_000)) : "";

      const textExact = raw === needle;
      const nameExact = name.length > 0 && name === needle;
      exact = textExact || nameExact;

      let matched: boolean;
      if (wantExact) {
        matched = exact;
      } else {
        const haystack = `${name} ${raw}`.toLowerCase();
        matched = haystack.includes(needleLower);
      }
      if (!matched) continue;
    }

    const textLen = normalizeWhitespace(el.textContent ?? "").length;
    let score = 0;
    if (isInteractive(el)) score += 500;
    if (exact) score += 1_000;
    score -= Math.min(textLen, 2_000) * 0.1;
    score += Math.min(depthOf(el), 80) * 0.5;

    scored.push({ el, score, exact });
  }

  if (scored.length === 0) {
    throw new BridgeError("ELEMENT_NOT_FOUND", "No element matched the given selector/text", {
      selector: locator.selector ?? null,
      text: locator.text ?? null,
      role: locator.role ?? null,
      tag: locator.tag ?? null,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const index = Math.max(0, Math.min(locator.index ?? 0, scored.length - 1));
  const chosen = scored[index];
  if (!chosen) {
    throw new BridgeError("ELEMENT_NOT_FOUND", "No element matched the given selector/text");
  }

  return { element: chosen.el, match: toMatch(chosen.el, index, scored.length) };
}

function scrollIntoViewSafe(el: Element, behavior: ScrollBehavior = "auto"): void {
  try {
    el.scrollIntoView?.({ block: "center", inline: "center", behavior });
  } catch {
    /* scrollIntoView may be unavailable (e.g. jsdom) */
  }
}

function focusElement(el: Element): void {
  try {
    const focusable = el as HTMLElement;
    if (typeof focusable.focus === "function") focusable.focus({ preventScroll: true });
  } catch {
    /* ignore */
  }
}

function buttonNumber(button: "left" | "right" | "middle"): number {
  if (button === "right") return 2;
  if (button === "middle") return 1;
  return 0;
}

function buttonMask(button: "left" | "right" | "middle"): number {
  if (button === "right") return 2;
  if (button === "middle") return 4;
  return 1;
}

function dispatchMouse(el: Element, type: string, init: MouseEventInit): void {
  try {
    el.dispatchEvent(new MouseEvent(type, init));
  } catch {
    /* ignore */
  }
}

function dispatchPointer(
  el: Element,
  type: string,
  init: MouseEventInit,
  button: "left" | "right" | "middle",
): void {
  if (typeof PointerEvent === "undefined") return;
  try {
    el.dispatchEvent(
      new PointerEvent(type, {
        ...init,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: buttonNumber(button),
        buttons: buttonMask(button),
      }),
    );
  } catch {
    /* ignore */
  }
}

export interface ClickOptions {
  button?: "left" | "right" | "middle";
  clickCount?: number;
}

export function clickElement(
  doc: Document,
  locator: TargetLocator,
  options: ClickOptions = {},
): ClickActionResult {
  const { element, match } = findTarget(doc, locator);
  const button = options.button ?? "left";
  const clickCount = Math.max(1, Math.min(options.clickCount ?? 1, 3));

  scrollIntoViewSafe(element);
  focusElement(element);

  const rect = match.rect;
  const clientX = rect ? rect.centerX : 0;
  const clientY = rect ? rect.centerY : 0;
  const base: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: doc.defaultView ?? null,
    clientX,
    clientY,
    screenX: clientX,
    screenY: clientY,
    button: buttonNumber(button),
    buttons: buttonMask(button),
    detail: 1,
  };

  dispatchPointer(element, "pointerdown", base, button);
  dispatchMouse(element, "mousedown", base);
  dispatchPointer(element, "pointerup", base, button);
  dispatchMouse(element, "mouseup", base);

  if (button === "right") {
    dispatchMouse(element, "contextmenu", base);
  } else if (button === "middle") {
    dispatchMouse(element, "auxclick", base);
    dispatchMouse(element, "click", base);
  } else {
    // Left click: use the native activation so default actions (submit,
    // navigation, checkbox toggling) still run, plus any extra clicks.
    try {
      const clickable = element as HTMLElement;
      if (clickCount === 1 && typeof clickable.click === "function") {
        clickable.click();
      } else {
        for (let i = 0; i < clickCount; i += 1) {
          dispatchMouse(element, "click", { ...base, detail: i + 1 });
        }
      }
    } catch {
      dispatchMouse(element, "click", base);
    }
  }

  return { action: "click", button, clickCount, matched: match };
}

function dispatchInputEvents(el: Element): void {
  try {
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  } catch {
    /* ignore */
  }
  try {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } catch {
    /* ignore */
  }
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  dispatchInputEvents(el);
}

function tryExecCommand(doc: Document, command: string, value?: string): boolean {
  try {
    if (typeof doc.execCommand !== "function") return false;
    return doc.execCommand(command, false, value);
  } catch {
    return false;
  }
}

function placeCaretAtEnd(doc: Document, el: Element): void {
  const selection = doc.defaultView?.getSelection?.() ?? null;
  if (!selection) return;
  try {
    const range = doc.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    /* ignore */
  }
}

function setEditableText(doc: Document, el: Element, text: string, clear: boolean): void {
  focusElement(el);
  placeCaretAtEnd(doc, el);

  if (clear) {
    const selection = doc.defaultView?.getSelection?.() ?? null;
    try {
      if (selection) {
        const range = doc.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      /* ignore */
    }
    const cleared = tryExecCommand(doc, "delete");
    if (!cleared) {
      el.textContent = "";
      dispatchInputEvents(el);
      placeCaretAtEnd(doc, el);
    }
  }

  if (text.length > 0) {
    const inserted = tryExecCommand(doc, "insertText", text);
    if (!inserted) {
      el.textContent = `${el.textContent ?? ""}${text}`;
      dispatchInputEvents(el);
    }
  }
}

export interface TypeOptions {
  clear?: boolean;
  submit?: boolean;
}

export function typeText(
  doc: Document,
  locator: TargetLocator,
  text: string,
  options: TypeOptions = {},
): TypeActionResult {
  const { element, match } = findTarget(doc, locator);
  const clear = options.clear === true;

  scrollIntoViewSafe(element);
  focusElement(element);

  if (element instanceof HTMLInputElement) {
    setNativeValue(element, clear ? text : `${element.value}${text}`);
  } else if (element instanceof HTMLTextAreaElement) {
    setNativeValue(element, clear ? text : `${element.value}${text}`);
  } else if (isEditable(element)) {
    setEditableText(doc, element, text, clear);
  } else {
    throw new BridgeError(
      "ELEMENT_NOT_INTERACTABLE",
      `Element <${element.tagName.toLowerCase()}> is not an input, textarea, or editable region`,
    );
  }

  let submitted = false;
  if (options.submit) {
    dispatchKey(element, doc, "Enter", []);
    submitted = true;
  }

  return { action: "type", text, submitted, matched: match };
}

interface KeyInfo {
  key: string;
  code: string;
  keyCode: number;
}

const NAMED_KEYS: Record<string, KeyInfo> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13 },
  Return: { key: "Enter", code: "Enter", keyCode: 13 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Esc: { key: "Escape", code: "Escape", keyCode: 27 },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  Space: { key: " ", code: "Space", keyCode: 32 },
  " ": { key: " ", code: "Space", keyCode: 32 },
};

function keyInfo(key: string): KeyInfo {
  const named = NAMED_KEYS[key];
  if (named) return named;
  const single = key;
  if (single.length === 1) {
    const upper = single.toUpperCase();
    const code = /^[a-z]$/i.test(single)
      ? `Key${upper}`
      : /^[0-9]$/.test(single)
        ? `Digit${single}`
        : "";
    return { key: single, code, keyCode: upper.charCodeAt(0) };
  }
  return { key: single, code: single, keyCode: 0 };
}

function dispatchKey(
  el: Element,
  doc: Document,
  key: string,
  modifiers: string[],
): void {
  const info = keyInfo(key);
  const init: KeyboardEventInit = {
    key: info.key,
    code: info.code,
    bubbles: true,
    cancelable: true,
    composed: true,
    altKey: modifiers.includes("Alt"),
    ctrlKey: modifiers.includes("Control"),
    metaKey: modifiers.includes("Meta"),
    shiftKey: modifiers.includes("Shift"),
  };

  const create = (type: string): KeyboardEvent | null => {
    try {
      const event = new KeyboardEvent(type, init);
      if (info.keyCode > 0) {
        try {
          Object.defineProperty(event, "keyCode", { get: () => info.keyCode });
          Object.defineProperty(event, "which", { get: () => info.keyCode });
        } catch {
          /* ignore */
        }
      }
      return event;
    } catch {
      return null;
    }
  };

  void doc;
  const down = create("keydown");
  if (down) el.dispatchEvent(down);
  if (info.key.length === 1) {
    const press = create("keypress");
    if (press) el.dispatchEvent(press);
  }
  const up = create("keyup");
  if (up) el.dispatchEvent(up);
}

export function pressKey(
  doc: Document,
  locator: TargetLocator | null | undefined,
  key: string,
  modifiers: string[] = [],
): PressKeyActionResult {
  let element: Element;
  let match: ElementMatch | null = null;

  if (locator) {
    const resolved = findTarget(doc, locator);
    element = resolved.element;
    match = resolved.match;
    scrollIntoViewSafe(element);
    focusElement(element);
  } else {
    element = (doc.activeElement as Element | null) ?? doc.body ?? doc.documentElement;
  }

  dispatchKey(element, doc, key, modifiers);
  return { action: "key", key, modifiers, matched: match };
}

export interface ScrollOptions {
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  to?: "top" | "bottom";
  behavior?: "auto" | "smooth";
}

export function scrollPage(
  doc: Document,
  locator: TargetLocator | null | undefined,
  options: ScrollOptions = {},
): ScrollActionResult {
  const win = doc.defaultView;
  const behavior: ScrollBehavior = options.behavior ?? "auto";
  let direction: "up" | "down" | "left" | "right" | null = options.direction ?? null;

  if (locator) {
    const { element } = findTarget(doc, locator);
    scrollIntoViewSafe(element, behavior);
  } else if (options.to === "top") {
    try {
      win?.scrollTo({ top: 0, behavior });
    } catch {
      /* ignore */
    }
  } else if (options.to === "bottom") {
    const height = doc.documentElement?.scrollHeight ?? 0;
    try {
      win?.scrollTo({ top: height, behavior });
    } catch {
      /* ignore */
    }
  } else {
    const amount = options.amount ?? 600;
    direction = direction ?? "down";
    let dx = 0;
    let dy = 0;
    if (direction === "up") dy = -amount;
    else if (direction === "down") dy = amount;
    else if (direction === "left") dx = -amount;
    else dx = amount;
    try {
      win?.scrollBy({ left: dx, top: dy, behavior });
    } catch {
      try {
        win?.scrollBy(dx, dy);
      } catch {
        /* ignore */
      }
    }
  }

  const docEl = doc.documentElement;
  return {
    action: "scroll",
    direction,
    scrollX: Math.round(win?.scrollX ?? 0),
    scrollY: Math.round(win?.scrollY ?? 0),
    documentWidth: docEl?.scrollWidth ?? 0,
    documentHeight: docEl?.scrollHeight ?? 0,
    viewportWidth: win?.innerWidth ?? docEl?.clientWidth ?? 0,
    viewportHeight: win?.innerHeight ?? docEl?.clientHeight ?? 0,
  };
}
