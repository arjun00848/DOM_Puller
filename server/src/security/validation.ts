import {
  MAX_MESSAGE_BYTES,
  parseClientMessage,
  withinSizeLimit,
  type ClientMessage,
} from "@bridge/shared";

export interface FrameValidation {
  ok: boolean;
  message?: ClientMessage;
  error?: string;
}

/**
 * Validates a raw WebSocket text frame: size, JSON shape, and protocol schema.
 */
export function validateFrame(raw: string | Buffer, maxBytes: number = MAX_MESSAGE_BYTES): FrameValidation {
  if (!withinSizeLimit(raw) || (typeof raw === "string" ? raw.length : raw.byteLength) > maxBytes) {
    return { ok: false, error: "MESSAGE_TOO_LARGE" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
  } catch {
    return { ok: false, error: "INVALID_JSON" };
  }
  const result = parseClientMessage(parsed);
  if (!result.ok) return { ok: false, error: result.error ?? "SCHEMA_VALIDATION_FAILED" };
  if (!result.value) return { ok: false, error: "SCHEMA_VALIDATION_FAILED" };
  return { ok: true, message: result.value };
}

export function frameByteLength(raw: string | Buffer): number {
  return typeof raw === "string" ? Buffer.byteLength(raw) : raw.byteLength;
}
