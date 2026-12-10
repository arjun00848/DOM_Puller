import type {
  BreadcrumbInfo,
  ButtonInfo,
  ElementRef,
  ExtractionOptions,
  FormFieldInfo,
  FormInfo,
  HeadingInfo,
  ImageInfo,
  LinkInfo,
  ListInfo,
  PageContent,
  PageInfo,
  ParagraphInfo,
  SearchMatch,
  SearchResult,
  SelectedTextResult,
  TableInfo,
  ViewportInfo,
} from "@bridge/shared";
import { MAX_ELEMENTS_DEFAULT, MAX_TEXT_LENGTH_DEFAULT } from "@bridge/shared";
import { extractMetadata } from "./metadata-extractor.js";
import {
  absoluteUrl,
  accessibleName,
  collectElements,
  domPath,
  elementRef,
  isExternalUrl,
  isVisible,
  normalizeWhitespace,
  stableSelector,
  truncate,
  visibleText,
} from "./dom-utils.js";

export type ResolvedOptions = Required<ExtractionOptions>;

export const DEFAULT_OPTIONS: ResolvedOptions = {
  includeHidden: false,
  includeNavigation: true,
  includeFooter: false,
  includeImages: true,
  includeLinks: true,
  includeForms: true,
  maxTextLength: MAX_TEXT_LENGTH_DEFAULT,
  maxElements: MAX_ELEMENTS_DEFAULT,
  mainContentOnly: false,
  maxDepth: 40,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function resolveOptions(options?: ExtractionOptions | null): ResolvedOptions {
  if (!options) return { ...DEFAULT_OPTIONS };
  return {
    includeHidden: options.includeHidden ?? DEFAULT_OPTIONS.includeHidden,
    includeNavigation: options.includeNavigation ?? DEFAULT_OPTIONS.includeNavigation,
    includeFooter: options.includeFooter ?? DEFAULT_OPTIONS.includeFooter,
    includeImages: options.includeImages ?? DEFAULT_OPTIONS.includeImages,
    includeLinks: options.includeLinks ?? DEFAULT_OPTIONS.includeLinks,
    includeForms: options.includeForms ?? DEFAULT_OPTIONS.includeForms,
    maxTextLength: clamp(
      options.maxTextLength ?? DEFAULT_OPTIONS.maxTextLength,
      16,
      100_000,
    ),
    maxElements: clamp(options.maxElements ?? DEFAULT_OPTIONS.maxElements, 1, 10_000),
    mainContentOnly: options.mainContentOnly ?? DEFAULT_OPTIONS.mainContentOnly,
    maxDepth: clamp(options.maxDepth ?? DEFAULT_OPTIONS.maxDepth, 1, 100),
  };
}

function textOf(el: Element, options: ResolvedOptions): string {
  return visibleText(el, {
    includeHidden: options.includeHidden,
    maxLength: options.maxTextLength,
    nodeBudget: Math.max(1_000, options.maxElements),
  });
}

function isInNavigation(el: Element): boolean {
  return Boolean(el.closest('nav, [role="navigation"]'));
}

function isInFooter(el: Element): boolean {
  return Boolean(el.closest('footer, [role="contentinfo"]'));
}

function shouldSkipByRegion(el: Element, options: ResolvedOptions): boolean {
  if (!options.includeNavigation && isInNavigation(el)) return true;
  if (!options.includeFooter && isInFooter(el)) return true;
  return false;
}

function hiddenByOptions(el: Element, options: ResolvedOptions): boolean {
  return !options.includeHidden && !isVisible(el);
}

function refFor(el: Element, type: string, options: ResolvedOptions): ElementRef {
  return elementRef(el, type, { includeHidden: options.includeHidden });
}

export interface MainRegion {
  element: Element;
  selector: string | null;
}

export function detectMainRegion(doc: Document, options: ResolvedOptions): MainRegion {
  if (!options.mainContentOnly) {
    return { element: doc.body ?? doc.documentElement, selector: "body" };
  }
  const candidates = Array.from(
    doc.querySelectorAll('main, [role="main"], article, #main, #content, [itemprop="articleBody"]'),
  );

  let best: Element | null = null;
  let bestLength = 0;
  for (const candidate of candidates.slice(0, 40)) {
    if (hiddenByOptions(candidate, options)) continue;
    const length = visibleText(candidate, {
      includeHidden: options.includeHidden,
      maxLength: 20_000,
      nodeBudget: 4_000,
    }).length;
    if (length > bestLength) {
      bestLength = length;
      best = candidate;
    }
  }

  if (best && bestLength >= 40) {
    return { element: best, selector: stableSelector(best) };
  }
  return { element: doc.body ?? doc.documentElement, selector: "body" };
}

function inRegion(el: Element, region: MainRegion): boolean {
  if (region.selector === "body") return true;
  try {
    return region.element === el || region.element.contains(el);
  } catch {
    return true;
  }
}

interface ExtractionState {
  options: ResolvedOptions;
  pageUrl: string;
  region: MainRegion;
  elementsVisited: number;
  truncated: boolean;
  sections: Record<string, number>;
}

function capReached(state: ExtractionState, section: string): boolean {
  const count = state.sections[section] ?? 0;
  if (count >= state.options.maxElements) {
    state.truncated = true;
    return true;
  }
  state.sections[section] = count + 1;
  return false;
}

function extractHeadingsFrom(
  elements: Element[],
  state: ExtractionState,
): HeadingInfo[] {
  const result: HeadingInfo[] = [];
  for (const el of elements) {
    const match = /^H([1-6])$/.exec(el.tagName);
    if (!match) continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "headings")) break;
    const text = textOf(el, state.options);
    if (!text) continue;
    result.push({
      ...refFor(el, "heading", state.options),
      level: Number(match[1]),
      text,
      id: el.id || null,
    });
  }
  return result;
}

function extractParagraphsFrom(
  elements: Element[],
  state: ExtractionState,
): ParagraphInfo[] {
  const result: ParagraphInfo[] = [];
  for (const el of elements) {
    if (el.tagName !== "P") continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "paragraphs")) break;
    const text = textOf(el, state.options);
    if (!text) continue;
    result.push({ ...refFor(el, "paragraph", state.options), text });
  }
  return result;
}

function extractLinksFrom(
  elements: Element[],
  state: ExtractionState,
): LinkInfo[] {
  if (!state.options.includeLinks) return [];
  const result: LinkInfo[] = [];
  for (const el of elements) {
    if (el.tagName !== "A" || !el.hasAttribute("href")) continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "links")) break;
    const rawHref = el.getAttribute("href") ?? "";
    if (!rawHref || rawHref.startsWith("javascript:")) continue;
    const href = absoluteUrl(rawHref, el.ownerDocument.baseURI || state.pageUrl);
    const text = accessibleName(el, state.options.maxTextLength);
    result.push({
      ...refFor(el, "link", state.options),
      text: truncate(text, state.options.maxTextLength),
      href,
      title: el.getAttribute("title"),
      rel: el.getAttribute("rel"),
      target: el.getAttribute("target"),
      external: isExternalUrl(href, state.pageUrl),
    });
  }
  return result;
}

function extractImagesFrom(
  elements: Element[],
  state: ExtractionState,
): ImageInfo[] {
  if (!state.options.includeImages) return [];
  const result: ImageInfo[] = [];
  for (const el of elements) {
    if (el.tagName !== "IMG") continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "images")) break;
    const img = el as HTMLImageElement;
    const rawSrc = img.currentSrc || img.getAttribute("src") || "";
    if (!rawSrc) continue;
    const src = absoluteUrl(rawSrc, el.ownerDocument.baseURI || state.pageUrl);
    const width = Number.isFinite(img.naturalWidth) && img.naturalWidth > 0 ? img.naturalWidth : img.width || null;
    const height =
      Number.isFinite(img.naturalHeight) && img.naturalHeight > 0 ? img.naturalHeight : img.height || null;
    result.push({
      ...refFor(el, "image", state.options),
      src,
      alt: img.getAttribute("alt"),
      title: img.getAttribute("title"),
      width: width ?? null,
      height: height ?? null,
      loading: img.getAttribute("loading"),
    });
  }
  return result;
}

function extractTablesFrom(
  elements: Element[],
  state: ExtractionState,
): TableInfo[] {
  const result: TableInfo[] = [];
  const MAX_ROWS = 200;
  const MAX_COLS = 40;
  for (const el of elements) {
    if (el.tagName !== "TABLE") continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "tables")) break;

    const allRows = Array.from(el.querySelectorAll("tr")).slice(0, MAX_ROWS);
    const headerRow = allRows.find((row) => row.querySelectorAll("th").length > 0);
    const headers = headerRow
      ? Array.from(headerRow.querySelectorAll("th"))
          .slice(0, MAX_COLS)
          .map((cell) => truncate(normalizeWhitespace(cell.textContent ?? ""), 500))
      : [];

    const rows: string[][] = [];
    for (const row of allRows) {
      if (row === headerRow) continue;
      const cells = Array.from(row.querySelectorAll("td, th"))
        .slice(0, MAX_COLS)
        .map((cell) => truncate(normalizeWhitespace(cell.textContent ?? ""), 1_000));
      if (cells.length > 0) rows.push(cells);
      if (rows.length >= MAX_ROWS) {
        state.truncated = true;
        break;
      }
    }

    const captionEl = el.querySelector("caption");
    const columnCount = Math.max(headers.length, ...rows.map((row) => row.length), 0);

    result.push({
      ...refFor(el, "table", state.options),
      caption: captionEl ? truncate(normalizeWhitespace(captionEl.textContent ?? ""), 500) : null,
      headers,
      rows,
      rowCount: rows.length,
      columnCount,
    });
  }
  return result;
}

function extractListsFrom(elements: Element[], state: ExtractionState): ListInfo[] {
  const result: ListInfo[] = [];
  for (const el of elements) {
    if (el.tagName !== "UL" && el.tagName !== "OL") continue;
    if (!inRegion(el, state.region)) continue;
    if (shouldSkipByRegion(el, state.options)) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "lists")) break;

    const items = Array.from(el.children)
      .filter((child) => child.tagName === "LI")
      .slice(0, 200)
      .map((li) => textOf(li, state.options))
      .filter((text) => text.length > 0);
    if (items.length === 0) continue;
    result.push({ ...refFor(el, "list", state.options), ordered: el.tagName === "OL", items });
  }
  return result;
}

const SENSITIVE_PATTERN =
  /pass(word|code|phrase)?|secret|token|otp|cvv|cvc|card|credit|ssn|social|security|auth|api[-_]?key|pin\b/i;

function isSensitiveField(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (type === "password") return true;
  }
  const autocomplete = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (autocomplete.includes("cc-") || autocomplete.includes("password")) return true;
  const probe = [
    el.getAttribute("name"),
    el.getAttribute("id"),
    el.getAttribute("placeholder"),
    el.getAttribute("aria-label"),
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ");
  return SENSITIVE_PATTERN.test(probe);
}

function extractField(el: Element, options: ResolvedOptions): FormFieldInfo | null {
  if (el.tagName === "INPUT") {
    const input = el as HTMLInputElement;
    const type = (input.getAttribute("type") ?? "text").toLowerCase();
    if (type === "hidden") return null;
  } else if (!["SELECT", "TEXTAREA"].includes(el.tagName)) {
    return null;
  }

  const sensitive = isSensitiveField(el);
  const hasValue = sensitive ? false : hasNonEmptyValue(el);
  const label = labelText(el);
  const disabled = (el as HTMLInputElement).disabled === true;
  const required = (el as HTMLInputElement).required === true;
  const readOnly = (el as HTMLInputElement).readOnly === true;

  return {
    ...refFor(el, "form-field", options),
    label,
    name: el.getAttribute("name"),
    inputType:
      el instanceof HTMLInputElement
        ? (el.getAttribute("type") ?? "text").toLowerCase()
        : el.tagName === "SELECT"
          ? "select"
          : "textarea",
    placeholder: el.getAttribute("placeholder"),
    required,
    disabled,
    readOnly,
    sensitive,
    hasValue: sensitive ? hasValueBoolean(el) : hasValue,
  };
}

function hasNonEmptyValue(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked;
    return el.value.trim().length > 0;
  }
  if (el instanceof HTMLTextAreaElement) return el.value.trim().length > 0;
  if (el instanceof HTMLSelectElement) return el.value.trim().length > 0;
  return false;
}

function hasValueBoolean(el: Element): boolean {
  return hasNonEmptyValue(el);
}

function labelText(el: Element): string | null {
  const doc = el.ownerDocument;
  const id = el.getAttribute("id");
  if (id) {
    const label = doc.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`);
    if (label) {
      const text = visibleText(label, { maxLength: 300, nodeBudget: 300 });
      if (text) return text;
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const text = visibleText(wrapping, { maxLength: 300, nodeBudget: 400 });
    if (text) return text;
  }
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel && ariaLabel.trim()) return truncate(normalizeWhitespace(ariaLabel), 300);
  return null;
}

function extractFormsFrom(elements: Element[], state: ExtractionState): FormInfo[] {
  if (!state.options.includeForms) return [];
  const result: FormInfo[] = [];
  const seenFields = new Set<Element>();

  for (const el of elements) {
    if (el.tagName !== "FORM") continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (capReached(state, "forms")) break;

    const fields: FormFieldInfo[] = [];
    for (const fieldEl of Array.from(el.querySelectorAll("input, select, textarea"))) {
      if (fields.length >= state.options.maxElements) {
        state.truncated = true;
        break;
      }
      if (seenFields.has(fieldEl)) continue;
      const field = extractField(fieldEl, state.options);
      if (!field) continue;
      seenFields.add(fieldEl);
      fields.push(field);
    }

    result.push({
      ...refFor(el, "form", state.options),
      action: el.getAttribute("action"),
      method: el.getAttribute("method"),
      fields,
    });
  }

  const orphanFields: FormFieldInfo[] = [];
  for (const el of elements) {
    if (!["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) continue;
    if (seenFields.has(el)) continue;
    if (el.closest("form")) continue;
    if (hiddenByOptions(el, state.options)) continue;
    if (orphanFields.length >= state.options.maxElements) {
      state.truncated = true;
      break;
    }
    const field = extractField(el, state.options);
    if (!field) continue;
    seenFields.add(el);
    orphanFields.push(field);
  }

  if (orphanFields.length > 0 && result.length < state.options.maxElements) {
    const body = el_ownerDocument(elements[0])?.body;
    if (body) {
      result.push({
        ...refFor(body, "form-group", state.options),
        action: null,
        method: null,
        fields: orphanFields,
      });
    }
  }

  return result;
}

function el_ownerDocument(el: Element | undefined): Document | null {
  return el?.ownerDocument ?? null;
}

function extractButtonsFrom(elements: Element[], state: ExtractionState): ButtonInfo[] {
  const result: ButtonInfo[] = [];
  const seen = new Set<Element>();

  const push = (el: Element, type: string | null, disabled: boolean): void => {
    if (seen.has(el)) return;
    if (shouldSkipByRegion(el, state.options)) return;
    if (hiddenByOptions(el, state.options)) return;
    if (capReached(state, "buttons")) return;
    seen.add(el);
    const name = accessibleName(el, state.options.maxTextLength);
    result.push({
      ...refFor(el, "button", state.options),
      text: truncate(textOf(el, state.options), state.options.maxTextLength),
      accessibleName: name,
      buttonType: type,
      disabled,
    });
  };

  for (const el of elements) {
    if (el.tagName === "BUTTON") {
      push(el, el.getAttribute("type"), (el as HTMLButtonElement).disabled);
    } else if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") ?? "").toLowerCase();
      if (["submit", "button", "reset", "image"].includes(type)) {
        push(el, type, (el as HTMLInputElement).disabled);
      }
    } else if (el.getAttribute("role") === "button") {
      const disabled = el.getAttribute("aria-disabled") === "true";
      push(el, null, disabled);
    }
  }
  return result;
}

function extractBreadcrumbsFrom(
  elements: Element[],
  state: ExtractionState,
): BreadcrumbInfo[] {
  const candidate = elements.find((el) => {
    const probe = `${el.getAttribute("aria-label") ?? ""} ${el.className} ${el.id}`.toLowerCase();
    return probe.includes("breadcrumb");
  });
  if (!candidate) return [];
  const links = Array.from(candidate.querySelectorAll("a, [itemprop='itemListElement']"))
    .slice(0, 20)
    .map((el) => {
      const text = truncate(visibleText(el, { maxLength: 200, nodeBudget: 300 }), 200);
      const hrefAttr = el.getAttribute("href");
      return {
        text,
        href: hrefAttr
          ? absoluteUrl(hrefAttr, el.ownerDocument.baseURI || state.pageUrl)
          : null,
      };
    })
    .filter((entry) => entry.text.length > 0);
  return links;
}

export function extractPageContent(
  doc: Document,
  optionsInput?: ExtractionOptions | null,
  pageUrl?: string,
): PageContent {
  const options = resolveOptions(optionsInput);
  const url = pageUrl ?? doc.location?.href ?? doc.baseURI ?? "about:blank";
  const region = detectMainRegion(doc, options);
  const scanLimit = clamp(options.maxElements * 4, 2_000, 20_000);
  const collected = collectElements(doc.body ?? doc.documentElement, scanLimit);

  const state: ExtractionState = {
    options,
    pageUrl: url,
    region,
    elementsVisited: collected.elements.length,
    truncated: collected.truncated,
    sections: {},
  };

  const headings = extractHeadingsFrom(collected.elements, state);
  const paragraphs = extractParagraphsFrom(collected.elements, state);
  const links = extractLinksFrom(collected.elements, state);
  const images = extractImagesFrom(collected.elements, state);
  const tables = extractTablesFrom(collected.elements, state);
  const lists = extractListsFrom(collected.elements, state);
  const forms = extractFormsFrom(collected.elements, state);
  const buttons = extractButtonsFrom(collected.elements, state);
  const breadcrumbs = extractBreadcrumbsFrom(collected.elements, state);
  const metadata = extractMetadata(doc, url);
  const mainContentText = visibleText(region.element, {
    includeHidden: options.includeHidden,
    maxLength: options.maxTextLength * 4,
    nodeBudget: 10_000,
  });

  return {
    headings,
    paragraphs,
    links,
    images,
    tables,
    lists,
    forms,
    buttons,
    breadcrumbs,
    metadata,
    mainContentText,
    stats: {
      elementsVisited: state.elementsVisited,
      truncated: state.truncated,
      durationMs: 0,
      mainRegionSelector: region.selector,
    },
  };
}

export function extractViewport(doc: Document): ViewportInfo {
  const win = doc.defaultView;
  const docEl = doc.documentElement;
  const width = win?.innerWidth ?? docEl?.clientWidth ?? 0;
  const height = win?.innerHeight ?? docEl?.clientHeight ?? 0;
  return {
    width,
    height,
    devicePixelRatio: win?.devicePixelRatio ?? 1,
    scrollX: Math.round(win?.scrollX ?? 0),
    scrollY: Math.round(win?.scrollY ?? 0),
    documentWidth: docEl?.scrollWidth ?? width,
    documentHeight: docEl?.scrollHeight ?? height,
  };
}

export function extractPageInfo(
  doc: Document,
  pageUrl: string,
  pageVersion: number,
  lastExtractionTimestamp: string | null,
): PageInfo {
  const url = pageUrl || doc.location?.href || doc.baseURI || "about:blank";
  let domain = "";
  try {
    domain = new URL(url).hostname;
  } catch {
    domain = "";
  }
  const readyState = (doc.readyState ?? "complete") as PageInfo["readyState"];
  return {
    url,
    title: doc.title ?? "",
    domain,
    language: doc.documentElement.getAttribute("lang") ?? null,
    readyState,
    viewport: extractViewport(doc),
    lastExtractionTimestamp,
    pageVersion,
  };
}

export function getSelectedText(doc: Document): SelectedTextResult {
  const win = doc.defaultView;
  const selection = win?.getSelection?.() ?? null;
  const text = selection?.toString() ?? "";
  let anchorTag: string | null = null;
  if (selection && selection.anchorNode) {
    const node = selection.anchorNode;
    if (node.nodeType === 1) {
      anchorTag = (node as Element).tagName.toLowerCase();
    } else if (node.parentElement) {
      anchorTag = node.parentElement.tagName.toLowerCase();
    }
  }
  return {
    text: truncate(normalizeWhitespace(text), 20_000),
    hasSelection: text.trim().length > 0,
    anchorNodeTag: anchorTag,
  };
}

export function searchPage(
  doc: Document,
  query: string,
  optionsInput?: ExtractionOptions | null,
  search: { caseSensitive?: boolean; maxResults?: number } = {},
): SearchResult {
  const options = resolveOptions(optionsInput);
  const caseSensitive = search.caseSensitive ?? false;
  const maxResults = clamp(search.maxResults ?? 50, 1, 200);
  const needle = caseSensitive ? query : query.toLowerCase();
  const scanLimit = clamp(options.maxElements * 4, 2_000, 20_000);
  const collected = collectElements(doc.body ?? doc.documentElement, scanLimit);
  const matches: SearchMatch[] = [];
  let matchCount = 0;

  for (const el of collected.elements) {
    if (matches.length >= maxResults) break;
    if (hiddenByOptions(el, options)) continue;

    const text = visibleText(el, {
      includeHidden: options.includeHidden,
      maxLength: options.maxTextLength * 2,
      nodeBudget: 2_000,
    });
    if (!text) continue;
    const haystack = caseSensitive ? text : text.toLowerCase();
    const index = haystack.indexOf(needle);
    if (index < 0) continue;

    let childMatched = false;
    for (const child of Array.from(el.children)) {
      const childText = visibleText(child, {
        includeHidden: options.includeHidden,
        maxLength: options.maxTextLength * 2,
        nodeBudget: 1_000,
      });
      const childHaystack = caseSensitive ? childText : childText.toLowerCase();
      if (childHaystack.includes(needle)) {
        childMatched = true;
        break;
      }
    }
    if (childMatched) continue;
    if (!inRegion(el, { element: doc.body, selector: "body" })) continue;

    matchCount += 1;
    const start = Math.max(0, index - 80);
    const end = Math.min(text.length, index + needle.length + 80);
    const snippet = `${start > 0 ? "\u2026" : ""}${text.slice(start, end)}${
      end < text.length ? "\u2026" : ""
    }`;

    matches.push({
      snippet,
      selector: safeSelector(el),
      path: safePath(el),
      tag: el.tagName.toLowerCase(),
      visible: isVisible(el),
    });
  }

  return { query, caseSensitive, matchCount, matches };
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
