import type { PageMetadata, StructuredDataItem } from "@bridge/shared";
import { normalizeWhitespace, truncate } from "./dom-utils.js";

const MAX_META_VALUE = 2_000;
const MAX_JSONLD_ITEMS = 20;
const MAX_JSONLD_CHARS = 200_000;

function metaValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = normalizeWhitespace(value);
  if (!normalized) return null;
  return truncate(normalized, MAX_META_VALUE);
}

function readMetaTags(doc: Document): Record<string, string> {
  const map: Record<string, string> = {};
  for (const meta of Array.from(doc.querySelectorAll("meta"))) {
    const key =
      meta.getAttribute("name") ??
      meta.getAttribute("property") ??
      meta.getAttribute("http-equiv") ??
      meta.getAttribute("itemprop");
    const content = meta.getAttribute("content");
    if (!key || content === null) continue;
    const normalizedKey = key.toLowerCase().trim();
    if (!normalizedKey || map[normalizedKey] !== undefined) continue;
    const value = metaValue(content);
    if (value) map[normalizedKey] = value;
  }
  return map;
}

function pickOpenGraph(metaTags: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(metaTags)) {
    if (key.startsWith("og:") || key.startsWith("article:") || key.startsWith("product:")) {
      result[key] = value;
    }
  }
  return result;
}

function pickTwitter(metaTags: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(metaTags)) {
    if (key.startsWith("twitter:")) result[key] = value;
  }
  return result;
}

function resolveUrl(href: string | null, baseUrl: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

function readCanonical(doc: Document, baseUrl: string): string | null {
  const link = doc.querySelector('link[rel="canonical"]');
  return resolveUrl(link?.getAttribute("href") ?? null, baseUrl);
}

function readFavicon(doc: Document, baseUrl: string): string | null {
  const candidates = [
    'link[rel="icon"]',
    'link[rel="shortcut icon"]',
    'link[rel="apple-touch-icon"]',
    'link[rel="apple-touch-icon-precomposed"]',
  ];
  for (const selector of candidates) {
    const link = doc.querySelector(selector);
    const href = resolveUrl(link?.getAttribute("href") ?? null, baseUrl);
    if (href) return href;
  }
  return null;
}

function readCharset(doc: Document): string | null {
  const meta = doc.querySelector("meta[charset]");
  const fromMeta = meta?.getAttribute("charset");
  if (fromMeta) return fromMeta.toUpperCase();
  return doc.characterSet ? doc.characterSet.toUpperCase() : null;
}

function parseJsonLd(scriptText: string): unknown[] {
  const text = scriptText.trim();
  if (!text || text.length > MAX_JSONLD_CHARS) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed.filter((item) => item && typeof item === "object");
    }
    if (parsed && typeof parsed === "object") return [parsed];
    return [];
  } catch {
    return [];
  }
}

function readStructuredData(doc: Document): StructuredDataItem[] {
  const items: StructuredDataItem[] = [];

  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    if (items.length >= MAX_JSONLD_ITEMS) break;
    const parsed = parseJsonLd(script.textContent ?? "");
    for (const entry of parsed) {
      if (items.length >= MAX_JSONLD_ITEMS) break;
      items.push({ format: "jsonld", data: entry });
    }
  }

  return items;
}

export function extractMetadata(doc: Document, pageUrl?: string): PageMetadata {
  const baseUrl = pageUrl ?? doc.location?.href ?? doc.baseURI ?? "about:blank";
  const metaTags = readMetaTags(doc);

  const keywordsRaw = metaTags["keywords"];
  const keywords = keywordsRaw
    ? keywordsRaw
        .split(",")
        .map((part) => normalizeWhitespace(part))
        .filter((part) => part.length > 0)
        .slice(0, 50)
    : [];

  const lang = doc.documentElement.getAttribute("lang") ?? metaTags["language"] ?? null;

  return {
    description:
      metaValue(metaTags["description"]) ??
      metaValue(metaTags["og:description"]) ??
      metaValue(metaTags["twitter:description"]),
    keywords,
    author: metaValue(metaTags["author"]) ?? metaValue(metaTags["article:author"]),
    canonicalUrl: readCanonical(doc, baseUrl),
    faviconUrl: readFavicon(doc, baseUrl),
    language: lang ? truncate(lang, 40) : null,
    charset: readCharset(doc),
    themeColor: metaValue(metaTags["theme-color"]),
    viewport: metaValue(metaTags["viewport"]),
    robots: metaValue(metaTags["robots"]),
    openGraph: pickOpenGraph(metaTags),
    twitter: pickTwitter(metaTags),
    structuredData: readStructuredData(doc),
    metaTags,
  };
}
