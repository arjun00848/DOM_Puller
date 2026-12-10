// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  extractPageContent,
  getSelectedText,
  searchPage,
} from "../src/content/dom-extractor.js";
import { extractAccessibilityTree } from "../src/content/accessibility-extractor.js";
import { extractMetadata } from "../src/content/metadata-extractor.js";
import { stableSelector, visibleText } from "../src/content/dom-utils.js";

const FIXTURE = `
  <main id="main-content">
    <h1 id="main-title">Example Heading</h1>
    <h2 hidden>Hidden Heading</h2>
    <p>This is the first paragraph with meaningful content.</p>
    <p style="display: none">Hidden paragraph</p>
    <a href="/about">About us</a>
    <a href="https://other.example.net/page" title="External">External link</a>
    <img src="/logo.png" alt="Company logo" width="120" height="40" loading="lazy" />
    <button type="button">Save changes</button>
    <ul><li>First item</li><li>Second item</li></ul>
    <table>
      <caption>Quarterly results</caption>
      <thead><tr><th>Quarter</th><th>Revenue</th></tr></thead>
      <tbody><tr><td>Q1</td><td>100</td></tr><tr><td>Q2</td><td>200</td></tr></tbody>
    </table>
    <nav aria-label="Breadcrumb">
      <a href="/">Home</a> / <a href="/docs">Docs</a>
    </nav>
    <form action="/submit" method="post">
      <label for="email">Email address</label>
      <input id="email" name="email" type="text" value="SecretValue123" />
      <label for="pw">Password</label>
      <input id="pw" name="password" type="password" value="hunter2" />
      <label for="terms">Accept terms</label>
      <input id="terms" name="terms" type="checkbox" required />
    </form>
    <div id="shadow-host"></div>
  </main>
`;

function resetDocument(): void {
  document.documentElement.innerHTML = "<head></head><body></body>";
  document.documentElement.lang = "en";
  document.title = "Example Website";
  document.head.innerHTML = `
    <meta name="description" content="An example page for tests" />
    <meta name="keywords" content="example, test" />
    <meta property="og:title" content="Example OG Title" />
    <meta name="twitter:card" content="summary" />
    <link rel="canonical" href="/canonical" />
    <link rel="icon" href="/favicon.ico" />
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Example"}</script>
  `;
  document.body.innerHTML = FIXTURE;
  const host = document.getElementById("shadow-host");
  if (host) {
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<h2>Shadow Heading</h2>";
  }
}

beforeEach(() => {
  resetDocument();
});

describe("DOM extraction", () => {
  it("extracts headings and skips hidden ones", () => {
    const content = extractPageContent(document);
    const texts = content.headings.map((heading) => heading.text);
    expect(texts).toContain("Example Heading");
    expect(texts).toContain("Shadow Heading");
    expect(texts).not.toContain("Hidden Heading");
    const h1 = content.headings.find((heading) => heading.text === "Example Heading");
    expect(h1?.level).toBe(1);
    expect(h1?.id).toBe("main-title");
    expect(h1?.selector).toBe("#main-title");
  });

  it("extracts paragraphs and excludes hidden paragraphs", () => {
    const content = extractPageContent(document);
    const text = content.paragraphs.map((paragraph) => paragraph.text).join(" ");
    expect(text).toContain("first paragraph");
    expect(text).not.toContain("Hidden paragraph");
  });

  it("extracts links with absolute URLs and external flag", () => {
    const content = extractPageContent(document);
    const about = content.links.find((link) => link.text === "About us");
    expect(about?.href).toContain("/about");
    expect(about?.external).toBe(false);

    const external = content.links.find((link) => link.href.includes("other.example.net"));
    expect(external?.href).toBe("https://other.example.net/page");
    expect(external?.external).toBe(true);
  });

  it("extracts images, tables, lists and buttons", () => {
    const content = extractPageContent(document);
    const image = content.images.find((entry) => entry.alt === "Company logo");
    expect(image?.src).toContain("/logo.png");

    const table = content.tables[0];
    expect(table?.caption).toBe("Quarterly results");
    expect(table?.headers).toEqual(["Quarter", "Revenue"]);
    expect(table?.rows[0]).toEqual(["Q1", "100"]);

    expect(content.lists[0]?.items).toEqual(["First item", "Second item"]);

    const button = content.buttons.find((entry) => entry.text.includes("Save changes"));
    expect(button?.accessibleName).toContain("Save changes");
  });

  it("extracts form labels but never field values", () => {
    const content = extractPageContent(document);
    const serialized = JSON.stringify(content);
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("SecretValue123");

    const fields = content.forms.flatMap((form) => form.fields);
    const email = fields.find((field) => field.name === "email");
    expect(email?.label).toBe("Email address");
    expect(email?.inputType).toBe("text");

    const password = fields.find((field) => field.name === "password");
    expect(password?.sensitive).toBe(true);

    const terms = fields.find((field) => field.name === "terms");
    expect(terms?.required).toBe(true);
  });

  it("extracts breadcrumbs from a labeled nav", () => {
    const content = extractPageContent(document);
    expect(content.breadcrumbs.map((crumb) => crumb.text)).toEqual(["Home", "Docs"]);
  });

  it("extracts metadata and JSON-LD", () => {
    const metadata = extractMetadata(document);
    expect(metadata.description).toBe("An example page for tests");
    expect(metadata.keywords).toEqual(["example", "test"]);
    expect(metadata.openGraph["og:title"]).toBe("Example OG Title");
    expect(metadata.twitter["twitter:card"]).toBe("summary");
    expect(metadata.canonicalUrl).toContain("/canonical");
    expect(metadata.structuredData.length).toBe(1);
    expect((metadata.structuredData[0]?.data as { "@type": string })["@type"]).toBe("Article");
  });

  it("limits extraction with options", () => {
    const content = extractPageContent(document, { maxElements: 1, mainContentOnly: true });
    expect(content.headings.length).toBeLessThanOrEqual(1);
  });
});

describe("page search and selection", () => {
  it("finds rendered text with snippets", () => {
    const result = searchPage(document, "first paragraph");
    expect(result.matchCount).toBeGreaterThan(0);
    expect(result.matches[0]?.snippet).toContain("first paragraph");
    expect(result.matches[0]?.selector).toBeTruthy();
  });

  it("supports case-sensitive search", () => {
    expect(searchPage(document, "EXAMPLE HEADING", undefined, { caseSensitive: true }).matchCount).toBe(0);
    expect(searchPage(document, "Example Heading", undefined, { caseSensitive: true }).matchCount).toBeGreaterThan(0);
  });

  it("returns an empty selection when nothing is selected", () => {
    const selection = getSelectedText(document);
    expect(selection.hasSelection).toBe(false);
  });
});

describe("accessibility tree", () => {
  it("produces a simplified semantic tree", () => {
    const tree = extractAccessibilityTree(document, { maxDepth: 30, maxNodes: 500 });
    expect(tree.root).not.toBeNull();
    expect(tree.nodeCount).toBeGreaterThan(0);
    expect(tree.truncated).toBe(false);

    const roles = new Set<string>();
    const visit = (node: NonNullable<typeof tree.root>): void => {
      roles.add(node.role);
      for (const child of node.children) visit(child);
    };
    if (tree.root) visit(tree.root);
    expect(roles.has("heading") || roles.has("main") || roles.has("navigation")).toBe(true);
  });
});

describe("DOM utilities", () => {
  it("builds stable selectors from ids", () => {
    const heading = document.getElementById("main-title");
    expect(heading).toBeTruthy();
    expect(stableSelector(heading as Element)).toBe("#main-title");
  });

  it("extracts visible text while skipping script/style and hidden content", () => {
    const main = document.getElementById("main-content") as Element;
    const text = visibleText(main, { maxLength: 5_000 });
    expect(text).toContain("Example Heading");
    expect(text).not.toContain("Hidden paragraph");
  });
});
