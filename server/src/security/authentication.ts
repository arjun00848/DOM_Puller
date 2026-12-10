import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time comparison. Both values are hashed first so differing lengths
 * cannot leak through timing or throw.
 */
export function tokensMatch(expected: string, provided: string): boolean {
  if (typeof expected !== "string" || typeof provided !== "string") return false;
  if (expected.length === 0 || provided.length === 0) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(provided).digest();
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\/[a-p]{32}$/;

export interface OriginValidation {
  allowed: boolean;
  reason: string;
  extensionId: string | null;
}

/**
 * Chrome extensions connect with Origin: chrome-extension://<id>.
 * Arbitrary websites (https://...) are always rejected.
 */
export function validateOrigin(
  origin: string | undefined | null,
  allowedOrigins: string[],
  allowMissing: boolean,
): OriginValidation {
  if (!origin) {
    return {
      allowed: allowMissing,
      reason: allowMissing ? "origin header absent; relying on token auth" : "origin header required",
      extensionId: null,
    };
  }

  if (allowedOrigins.length > 0) {
    const match = allowedOrigins.includes(origin);
    return {
      allowed: match,
      reason: match ? "origin in allowlist" : "origin not in allowlist",
      extensionId: match ? extractExtensionId(origin) : null,
    };
  }

  if (EXTENSION_ORIGIN_PATTERN.test(origin)) {
    return { allowed: true, reason: "chrome extension origin", extensionId: extractExtensionId(origin) };
  }

  return {
    allowed: false,
    reason: "origin is not a chrome-extension origin",
    extensionId: null,
  };
}

export function extractExtensionId(origin: string): string | null {
  const match = /^chrome-extension:\/\/([^/]+)/.exec(origin);
  return match?.[1] ?? null;
}
