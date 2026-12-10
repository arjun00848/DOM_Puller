import { DEFAULT_CACHE_TTL_MS, DEFAULT_WS_URL, SERVER_VERSION } from "@bridge/shared";

export interface BridgeSettings {
  enabled: boolean;
  serverUrl: string;
  token: string;
  cacheTtlMs: number;
}

export const DEFAULT_SETTINGS: BridgeSettings = {
  enabled: true,
  serverUrl: DEFAULT_WS_URL,
  token: "",
  cacheTtlMs: DEFAULT_CACHE_TTL_MS,
};

export type ConnectionState =
  | "disabled"
  | "disconnected"
  | "connecting"
  | "connected"
  | "error"
  | "unauthorized";

export interface BridgeStatus {
  state: ConnectionState;
  message: string;
  serverVersion: string | null;
  sessionId: string | null;
  lastConnectedAt: string | null;
  lastErrorAt: string | null;
  reconnectAttempts: number;
  updatedAt: string;
}

export const SETTINGS_KEY = "bridgeSettings";
export const STATUS_KEY = "bridgeStatus";

export const DEFAULT_STATUS: BridgeStatus = {
  state: "disconnected",
  message: "Not connected",
  serverVersion: null,
  sessionId: null,
  lastConnectedAt: null,
  lastErrorAt: null,
  reconnectAttempts: 0,
  updatedAt: new Date(0).toISOString(),
};

export function normalizeServerUrl(value: string | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return DEFAULT_WS_URL;
  try {
    const url = new URL(raw);
    if (url.protocol !== "ws:" && url.protocol !== "wss:") return DEFAULT_WS_URL;
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") return DEFAULT_WS_URL;
    return url.toString().replace(/\/$/, "");
  } catch {
    return DEFAULT_WS_URL;
  }
}

export async function getSettings(): Promise<BridgeSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = stored[SETTINGS_KEY] as Partial<BridgeSettings> | undefined;
  return {
    enabled: raw?.enabled ?? DEFAULT_SETTINGS.enabled,
    serverUrl: normalizeServerUrl(raw?.serverUrl),
    token: typeof raw?.token === "string" ? raw.token : DEFAULT_SETTINGS.token,
    cacheTtlMs:
      typeof raw?.cacheTtlMs === "number" && raw.cacheTtlMs >= 0
        ? raw.cacheTtlMs
        : DEFAULT_SETTINGS.cacheTtlMs,
  };
}

export async function saveSettings(settings: BridgeSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

export async function getStatus(): Promise<BridgeStatus> {
  const stored = await chrome.storage.local.get(STATUS_KEY);
  return (stored[STATUS_KEY] as BridgeStatus | undefined) ?? { ...DEFAULT_STATUS };
}

export async function setStatus(status: BridgeStatus): Promise<void> {
  await chrome.storage.local.set({ [STATUS_KEY]: status });
}

export function makeStatus(partial: Partial<BridgeStatus> & Pick<BridgeStatus, "state" | "message">): BridgeStatus {
  return {
    ...DEFAULT_STATUS,
    serverVersion: SERVER_VERSION,
    ...partial,
    updatedAt: new Date().toISOString(),
  };
}
