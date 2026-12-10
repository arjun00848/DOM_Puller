import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_MESSAGE_BYTES, withinSizeLimit } from "@bridge/shared";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browser-safe frame size guard", () => {
  it("does not depend on Node's Buffer global", () => {
    vi.stubGlobal("Buffer", undefined);
    expect(typeof (globalThis as { Buffer?: unknown }).Buffer).toBe("undefined");
    expect(withinSizeLimit('{"type":"REGISTER_ACK","success":true}')).toBe(true);
    expect(withinSizeLimit(new Uint8Array([1, 2, 3]))).toBe(true);
  });

  it("counts UTF-8 bytes and enforces the cap", () => {
    expect(withinSizeLimit("é".repeat(MAX_MESSAGE_BYTES / 2))).toBe(true);
    expect(withinSizeLimit("a".repeat(MAX_MESSAGE_BYTES + 1))).toBe(false);
    expect(withinSizeLimit(new Uint8Array(MAX_MESSAGE_BYTES + 1))).toBe(false);
  });
});
