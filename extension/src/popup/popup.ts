import {
  DEFAULT_SETTINGS,
  getSettings,
  getStatus,
  normalizeServerUrl,
  saveSettings,
  STATUS_KEY,
  SETTINGS_KEY,
  type BridgeStatus,
} from "../shared/settings.js";
import type { BridgeSettings } from "../shared/settings.js";

function el<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const enabledInput = el<HTMLInputElement>("enabled");
const serverUrlInput = el<HTMLInputElement>("serverUrl");
const tokenInput = el<HTMLInputElement>("token");
const toggleTokenButton = el<HTMLButtonElement>("toggleToken");
const saveButton = el<HTMLButtonElement>("save");
const reconnectButton = el<HTMLButtonElement>("reconnect");
const statusPill = el<HTMLSpanElement>("statusPill");
const statusMessage = el<HTMLDivElement>("statusMessage");
const statusDetails = el<HTMLDivElement>("statusDetails");
const formMessage = el<HTMLDivElement>("formMessage");

let current: BridgeSettings = { ...DEFAULT_SETTINGS };

function renderStatus(status: BridgeStatus): void {
  statusPill.textContent = status.state;
  statusPill.className = `pill ${status.state}`;
  statusMessage.textContent = status.message;

  const parts: string[] = [];
  if (status.sessionId) parts.push(`session: ${status.sessionId.slice(0, 12)}\u2026`);
  if (status.serverVersion) parts.push(`server: ${status.serverVersion}`);
  if (status.lastConnectedAt) {
    parts.push(`connected: ${new Date(status.lastConnectedAt).toLocaleTimeString()}`);
  }
  if (status.reconnectAttempts > 0) parts.push(`attempts: ${status.reconnectAttempts}`);
  statusDetails.textContent = parts.join("  |  ");
}

async function load(): Promise<void> {
  current = await getSettings();
  enabledInput.checked = current.enabled;
  serverUrlInput.value = current.serverUrl;
  tokenInput.value = current.token;
  renderStatus(await getStatus());
}

async function persist(): Promise<void> {
  const next: BridgeSettings = {
    ...current,
    enabled: enabledInput.checked,
    serverUrl: normalizeServerUrl(serverUrlInput.value),
    token: tokenInput.value.trim(),
  };
  current = next;
  await saveSettings(next);
}

saveButton.addEventListener("click", () => {
  void (async () => {
    try {
      formMessage.textContent = "";
      if (!tokenInput.value.trim()) {
        formMessage.textContent = "A pairing token is required. Copy it from the server console.";
        formMessage.className = "form-message error";
        return;
      }
      await persist();
      formMessage.textContent = "Saved. Reconnecting\u2026";
      formMessage.className = "form-message ok";
      await chrome.runtime.sendMessage({ type: "RECONNECT" });
    } catch (error) {
      formMessage.textContent = error instanceof Error ? error.message : String(error);
      formMessage.className = "form-message error";
    }
  })();
});

reconnectButton.addEventListener("click", () => {
  void (async () => {
    formMessage.textContent = "Reconnecting\u2026";
    formMessage.className = "form-message ok";
    try {
      await persist();
      await chrome.runtime.sendMessage({ type: "RECONNECT" });
    } catch (error) {
      formMessage.textContent = error instanceof Error ? error.message : String(error);
      formMessage.className = "form-message error";
    }
  })();
});

enabledInput.addEventListener("change", () => {
  void persist();
});

toggleTokenButton.addEventListener("click", () => {
  const isPassword = tokenInput.type === "password";
  tokenInput.type = isPassword ? "text" : "password";
  toggleTokenButton.textContent = isPassword ? "Hide" : "Show";
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (STATUS_KEY in changes) {
    const status = changes[STATUS_KEY]?.newValue as BridgeStatus | undefined;
    if (status) renderStatus(status);
  }
  if (SETTINGS_KEY in changes) {
    const settings = changes[SETTINGS_KEY]?.newValue as Partial<BridgeSettings> | undefined;
    if (settings) {
      current = { ...current, ...settings };
      enabledInput.checked = current.enabled;
      serverUrlInput.value = current.serverUrl;
    }
  }
});

void load();
