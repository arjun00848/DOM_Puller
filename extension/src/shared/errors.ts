import type { ErrorCodeName } from "@bridge/shared";

export class BridgeError extends Error {
  constructor(
    public readonly code: ErrorCodeName,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "BridgeError";
  }

  toDetail(): { code: ErrorCodeName; message: string; details?: unknown } {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

export function errorCodeOf(error: unknown, fallback: ErrorCodeName = "INTERNAL_ERROR"): {
  code: string;
  message: string;
} {
  if (error instanceof BridgeError) return { code: error.code, message: error.message };
  if (error instanceof Error) return { code: fallback, message: error.message };
  return { code: fallback, message: String(error) };
}
