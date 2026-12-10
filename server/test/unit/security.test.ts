import { describe, expect, it } from "vitest";
import {
  extractExtensionId,
  tokensMatch,
  validateOrigin,
} from "../../src/security/authentication.js";
import { isAllowedAction } from "../../src/security/permissions.js";

describe("security validation", () => {
  it("compares tokens in constant time", () => {
    expect(tokensMatch("correct-token-value-123", "correct-token-value-123")).toBe(true);
    expect(tokensMatch("correct-token-value-123", "wrong-token-value-1234")).toBe(false);
    expect(tokensMatch("", "")).toBe(false);
  });

  it("accepts chrome-extension origins by default", () => {
    const origin = `chrome-extension://${"a".repeat(32)}`;
    const result = validateOrigin(origin, [], true);
    expect(result.allowed).toBe(true);
    expect(result.extensionId).toBe("a".repeat(32));
  });

  it("rejects arbitrary website origins", () => {
    const result = validateOrigin("https://evil.example.com", [], true);
    expect(result.allowed).toBe(false);
  });

  it("honors an explicit origin allowlist", () => {
    const allowed = ["chrome-extension://abcdefghijklmnopabcdefghijklmnop"];
    expect(validateOrigin(allowed[0], allowed, false).allowed).toBe(true);
    expect(validateOrigin("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", allowed, false).allowed).toBe(
      false,
    );
  });

  it("rejects missing origins when configured", () => {
    expect(validateOrigin(null, [], false).allowed).toBe(false);
    expect(validateOrigin(null, [], true).allowed).toBe(true);
  });

  it("extracts extension ids", () => {
    expect(extractExtensionId(`chrome-extension://${"b".repeat(32)}/popup.html`)).toBe(
      "b".repeat(32),
    );
    expect(extractExtensionId("https://example.com")).toBeNull();
  });

  it("rejects non read-only actions", () => {
    expect(isAllowedAction("EXTRACT_PAGE_CONTENT")).toBe(true);
    expect(isAllowedAction("CLICK_BUTTON")).toBe(false);
    expect(isAllowedAction("EXECUTE_JAVASCRIPT")).toBe(false);
  });
});
