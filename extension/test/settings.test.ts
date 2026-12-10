import { describe, expect, it } from "vitest";
import { DEFAULT_WS_URL } from "@bridge/shared";
import { normalizeServerUrl } from "../src/shared/settings.js";

describe("extension settings validation", () => {
  it("accepts loopback websocket URLs", () => {
    expect(normalizeServerUrl("ws://127.0.0.1:8765")).toBe("ws://127.0.0.1:8765");
    expect(normalizeServerUrl("ws://localhost:9999")).toBe("ws://localhost:9999");
  });

  it("falls back for non-loopback or non-websocket URLs", () => {
    expect(normalizeServerUrl("ws://evil.example.com:8765")).toBe(DEFAULT_WS_URL);
    expect(normalizeServerUrl("https://localhost:8765")).toBe(DEFAULT_WS_URL);
    expect(normalizeServerUrl("")).toBe(DEFAULT_WS_URL);
    expect(normalizeServerUrl("not a url")).toBe(DEFAULT_WS_URL);
  });
});
