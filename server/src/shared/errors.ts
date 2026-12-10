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

export function toBridgeError(error: unknown): BridgeError {
  if (error instanceof BridgeError) return error;
  if (error instanceof Error) return new BridgeError("INTERNAL_ERROR", error.message);
  return new BridgeError("INTERNAL_ERROR", String(error));
}
