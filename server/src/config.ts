import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

export interface ServerConfig {
  host: string;
  port: number;
  token: string;
  tokenPath: string;
  tokenGenerated: boolean;
  allowedOrigins: string[];
  allowMissingOrigin: boolean;
  maxMessageBytes: number;
  requestTimeoutMs: number;
  heartbeatIntervalMs: number;
  maxConnections: number;
  logLevel: string;
  allowWrite: boolean;
}

export function defaultTokenPath(): string {
  return join(homedir(), ".browser-context-bridge", "token");
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) return fallback;
  return parsed;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function resolveTokenPath(value: string | undefined): string {
  const raw = value?.trim() || defaultTokenPath();
  return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

async function loadOrCreateToken(tokenPath: string, logger: { info: (m: string, meta?: Record<string, unknown>) => void }): Promise<{
  token: string;
  generated: boolean;
}> {
  const envToken = process.env.BRIDGE_TOKEN?.trim();
  if (envToken) {
    if (envToken.length < 16) {
      throw new Error("BRIDGE_TOKEN must be at least 16 characters long");
    }
    return { token: envToken, generated: false };
  }

  try {
    const existing = (await readFile(tokenPath, "utf8")).trim();
    if (existing.length >= 16) return { token: existing, generated: false };
  } catch {
    /* generate below */
  }

  const token = generateToken();
  await mkdir(dirname(tokenPath), { recursive: true });
  await writeFile(tokenPath, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  logger.info("Generated new pairing token", { tokenPath });
  return { token, generated: true };
}

export async function loadConfig(
  logger: { info: (m: string, meta?: Record<string, unknown>) => void },
): Promise<ServerConfig> {
  const host = process.env.BRIDGE_HOST?.trim() || "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(
      `Refusing to bind to '${host}'. The bridge must listen on 127.0.0.1 for security.`,
    );
  }

  const tokenPath = resolveTokenPath(process.env.BRIDGE_TOKEN_FILE);
  const { token, generated } = await loadOrCreateToken(tokenPath, logger);

  return {
    host,
    port: parsePort(process.env.BRIDGE_PORT, 8765),
    token,
    tokenPath,
    tokenGenerated: generated,
    allowedOrigins: parseAllowedOrigins(process.env.BRIDGE_ALLOWED_ORIGINS),
    allowMissingOrigin: (process.env.BRIDGE_ALLOW_MISSING_ORIGIN ?? "true") !== "false",
    maxMessageBytes: parseNumber(process.env.BRIDGE_MAX_MESSAGE_BYTES, 8 * 1024 * 1024),
    requestTimeoutMs: parseNumber(process.env.BRIDGE_REQUEST_TIMEOUT_MS, 15_000),
    heartbeatIntervalMs: parseNumber(process.env.BRIDGE_HEARTBEAT_INTERVAL_MS, 15_000),
    maxConnections: parseNumber(process.env.BRIDGE_MAX_CONNECTIONS, 5),
    logLevel: process.env.LOG_LEVEL ?? "info",
    allowWrite: (process.env.BRIDGE_ALLOW_WRITE ?? "false").toLowerCase() === "true",
  };
}
