/**
 * Shared, transport-agnostic data model for extraction results.
 * These are the normalized shapes returned by the extension and forwarded to MCP clients.
 */

export interface ExtractionOptions {
  /** Include elements that are visually hidden (default false). */
  includeHidden?: boolean;
  /** Include <nav> content in page content extraction (default true). */
  includeNavigation?: boolean;
  /** Include <footer> content (default false). */
  includeFooter?: boolean;
  /** Include images (default true). */
  includeImages?: boolean;
  /** Include links (default true). */
  includeLinks?: boolean;
  /** Include forms and field labels (values are never extracted) (default true). */
  includeForms?: boolean;
  /** Truncate each text field to this many characters. */
  maxTextLength?: number;
  /** Cap the number of collected elements per collection. */
  maxElements?: number;
  /** Limit extraction to the detected main content region. */
  mainContentOnly?: boolean;
  /** Maximum DOM traversal depth for the accessibility tree. */
  maxDepth?: number;
}

export interface ElementRef {
  /** Human-readable element type, e.g. "heading", "link", "button". */
  type: string;
  /** Tag name in lower case. */
  tag: string;
  /** A reasonably stable CSS selector, or null if none could be derived. */
  selector: string | null;
  /** Structural path from <html> to the element. */
  path: string | null;
  /** Whether the element is currently visible. */
  visible: boolean;
}

export interface HeadingInfo extends ElementRef {
  level: number;
  text: string;
  id: string | null;
}

export interface ParagraphInfo extends ElementRef {
  text: string;
}

export interface LinkInfo extends ElementRef {
  text: string;
  href: string;
  title: string | null;
  rel: string | null;
  target: string | null;
  external: boolean;
}

export interface ImageInfo extends ElementRef {
  src: string;
  alt: string | null;
  title: string | null;
  width: number | null;
  height: number | null;
  loading: string | null;
}

export interface TableInfo extends ElementRef {
  caption: string | null;
  headers: string[];
  rows: string[][];
  rowCount: number;
  columnCount: number;
}

export interface ListInfo extends ElementRef {
  ordered: boolean;
  items: string[];
}

export interface ButtonInfo extends ElementRef {
  text: string;
  accessibleName: string;
  buttonType: string | null;
  disabled: boolean;
}

export interface FormFieldInfo extends ElementRef {
  /** Visible label / accessible name. */
  label: string | null;
  name: string | null;
  inputType: string;
  placeholder: string | null;
  required: boolean;
  disabled: boolean;
  readOnly: boolean;
  /** True when the field is considered sensitive. Value is NEVER included. */
  sensitive: boolean;
  /** Whether the field currently has a non-empty value. Value is NEVER included. */
  hasValue: boolean;
}

export interface FormInfo extends ElementRef {
  action: string | null;
  method: string | null;
  fields: FormFieldInfo[];
}

export interface BreadcrumbInfo {
  text: string;
  href: string | null;
}

export interface StructuredDataItem {
  format: "jsonld" | "microdata";
  data: unknown;
}

export interface PageMetadata {
  description: string | null;
  keywords: string[];
  author: string | null;
  canonicalUrl: string | null;
  faviconUrl: string | null;
  language: string | null;
  charset: string | null;
  themeColor: string | null;
  viewport: string | null;
  robots: string | null;
  openGraph: Record<string, string>;
  twitter: Record<string, string>;
  structuredData: StructuredDataItem[];
  metaTags: Record<string, string>;
}

export interface PageContent {
  headings: HeadingInfo[];
  paragraphs: ParagraphInfo[];
  links: LinkInfo[];
  images: ImageInfo[];
  tables: TableInfo[];
  lists: ListInfo[];
  forms: FormInfo[];
  buttons: ButtonInfo[];
  breadcrumbs: BreadcrumbInfo[];
  metadata: PageMetadata;
  mainContentText: string;
  stats: ExtractionStats;
}

export interface ExtractionStats {
  elementsVisited: number;
  truncated: boolean;
  durationMs: number;
  mainRegionSelector: string | null;
}

export interface ViewportInfo {
  width: number;
  height: number;
  devicePixelRatio: number;
  scrollX: number;
  scrollY: number;
  documentWidth: number;
  documentHeight: number;
}

export interface PageInfo {
  url: string;
  title: string;
  domain: string;
  language: string | null;
  readyState: DocumentReadyStateLike;
  viewport: ViewportInfo;
  lastExtractionTimestamp: string | null;
  pageVersion: number;
}

export type DocumentReadyStateLike = "loading" | "interactive" | "complete";

export interface TabInfo {
  tabId: number;
  windowId: number;
  index: number;
  active: boolean;
  url: string | null;
  title: string | null;
  domain: string | null;
  faviconUrl: string | null;
  status: "loading" | "complete" | "unloaded" | null;
  restricted: boolean;
  audible: boolean | null;
  pinned: boolean;
  lastAccessed: number | null;
}

export interface ActiveTabResult extends TabInfo {
  page: PageInfo | null;
  contentScriptAvailable: boolean;
}

export interface DomSnapshot {
  tabId: number;
  url: string;
  title: string;
  timestamp: string;
  pageVersion: number;
  viewport: ViewportInfo;
  content: PageContent;
}

export interface SearchMatch {
  /** Surrounding text with the query highlighted conceptually (plain text). */
  snippet: string;
  selector: string | null;
  path: string | null;
  tag: string;
  visible: boolean;
}

export interface SearchResult {
  query: string;
  caseSensitive: boolean;
  matchCount: number;
  matches: SearchMatch[];
}

export interface AccessibilityNode {
  role: string;
  name: string;
  tag: string;
  level?: number;
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  expanded?: boolean;
  selector: string | null;
  children: AccessibilityNode[];
}

export interface AccessibilityTree {
  root: AccessibilityNode | null;
  nodeCount: number;
  truncated: boolean;
}

export interface SelectedTextResult {
  text: string;
  hasSelection: boolean;
  anchorNodeTag: string | null;
}

export interface TabMetadataResult {
  tab: TabInfo;
  page: PageInfo | null;
  metadata: PageMetadata | null;
}

/* -------------------------------------------------------------------------- */
/* Interaction (write) model                                                  */
/* -------------------------------------------------------------------------- */

/** How the caller identifies a single element for an interaction. */
export interface TargetLocator {
  /** CSS selector; narrowed further by text/role/tag when present. */
  selector?: string;
  /** Visible text or accessible name to match. */
  text?: string;
  /** Require an exact (normalized) text match instead of substring. */
  exact?: boolean;
  /** Restrict to elements with this ARIA/logical role (e.g. "button"). */
  role?: string;
  /** Restrict to this tag name (case-insensitive, e.g. "button"). */
  tag?: string;
  /** Which match to use when several qualify (default 0 = best). */
  index?: number;
  /** Consider visually hidden elements (default false). */
  includeHidden?: boolean;
}

export interface ElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/** Metadata about the element an interaction resolved to. */
export interface ElementMatch {
  tag: string;
  role: string | null;
  text: string;
  accessibleName: string;
  selector: string | null;
  path: string | null;
  visible: boolean;
  /** How many elements matched the locator before `index` selection. */
  matchCount: number;
  /** Index of the chosen match within the ordered match list. */
  index: number;
  rect: ElementRect | null;
}

export interface ClickActionResult {
  action: "click";
  button: "left" | "right" | "middle";
  clickCount: number;
  matched: ElementMatch;
}

export interface TypeActionResult {
  action: "type";
  text: string;
  submitted: boolean;
  matched: ElementMatch;
}

export interface PressKeyActionResult {
  action: "key";
  key: string;
  modifiers: string[];
  matched: ElementMatch | null;
}

export interface ScrollActionResult {
  action: "scroll";
  direction: "up" | "down" | "left" | "right" | null;
  scrollX: number;
  scrollY: number;
  documentWidth: number;
  documentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

export type InteractionResult =
  | ClickActionResult
  | TypeActionResult
  | PressKeyActionResult
  | ScrollActionResult;

/** Normalized command result envelope returned by the extension. */
export interface CommandSuccess<T> {
  success: true;
  data: T;
  durationMs: number;
  cached?: boolean;
}

export interface CommandFailure {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  durationMs?: number;
}

export type CommandResult<T> = CommandSuccess<T> | CommandFailure;
