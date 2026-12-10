import { describe, expect, it } from "vitest";
import {
  parseClientMessage,
  parseServerMessage,
  withinSizeLimit,
} from "@bridge/shared";

const validRegister = {
  type: "REGISTER",
  clientId: "chrome-extension",
  version: "1.0.0",
  protocolVersion: "1.0.0",
  token: "a".repeat(43),
};

describe("message schema validation", () => {
  it("accepts a valid REGISTER message", () => {
    const result = parseClientMessage(validRegister);
    expect(result.ok).toBe(true);
    expect(result.value?.type).toBe("REGISTER");
  });

  it("accepts a valid REQUEST message", () => {
    const result = parseServerMessage({
      type: "REQUEST",
      requestId: "req_123",
      action: "EXTRACT_PAGE_CONTENT",
      payload: { tabId: 1 },
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a valid RESPONSE message", () => {
    const result = parseClientMessage({
      type: "RESPONSE",
      requestId: "req_123",
      success: true,
      data: { headings: [] },
      durationMs: 4,
      cached: false,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects unknown action names", () => {
    const result = parseServerMessage({
      type: "REQUEST",
      requestId: "req_1",
      action: "CLICK_BUTTON",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects messages missing required fields", () => {
    const result = parseClientMessage({ type: "REGISTER", clientId: "x" });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it("rejects oversized frames", () => {
    const huge = "x".repeat(9 * 1024 * 1024);
    expect(withinSizeLimit(huge)).toBe(false);
  });

  it("rejects unknown message types", () => {
    const result = parseClientMessage({ type: "SHUTDOWN" });
    expect(result.ok).toBe(false);
  });
});
