import {
  getSettings,
  getStatus,
  makeStatus,
  setStatus,
  SETTINGS_KEY,
  type BridgeStatus,
} from "../shared/settings.js";
import { createLogger } from "../shared/logger.js";
import { MessageRouter } from "./message-router.js";
import { TabManager } from "./tab-manager.js";
import { BridgeWebSocketClient, type ClientRequestResult } from "./websocket-client.js";

const logger = createLogger("service-worker");
const tabManager = new TabManager(logger);
const messageRouter = new MessageRouter(tabManager, logger);
const KEEPALIVE_ALARM = "bridge-keepalive";

let client: BridgeWebSocketClient | null = null;
let initialized = false;
let settingsRestartTimer: ReturnType<typeof setTimeout> | null = null;

function updateBadge(status: BridgeStatus): void {
  const text =
    status.state === "connected"
      ? "ON"
      : status.state === "connecting"
        ? "..."
        : status.state === "error" || status.state === "unauthorized"
          ? "!"
          : "";
  try {
    void chrome.action.setBadgeText({ text });
    const color =
      status.state === "connected"
        ? "#16a34a"
        : status.state === "connecting"
          ? "#d97706"
          : "#dc2626";
    void chrome.action.setBadgeBackgroundColor({ color });
  } catch {
    /* action API may be unavailable in some contexts */
  }
}

function getClient(): BridgeWebSocketClient {
  if (client) return client;
  client = new BridgeWebSocketClient({
    getSettings,
    logger,
    onStatus: (status) => {
      updateBadge(status);
      void setStatus(status);
    },
    onRequest: async (message): Promise<ClientRequestResult> => {
      const result = await messageRouter.handle(message);
      return result;
    },
  });
  return client;
}

async function initialize(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const settings = await getSettings();
    const bridge = getClient();
    if (!settings.enabled) {
      const status = makeStatus({ state: "disabled", message: "Bridge is disabled" });
      updateBadge(status);
      await setStatus(status);
      return;
    }
    if (!settings.token) {
      const status = makeStatus({
        state: "error",
        message: "Pairing token not configured. Open the extension popup.",
      });
      updateBadge(status);
      await setStatus(status);
      return;
    }
    await bridge.start();
  } catch (error) {
    logger.error("Initialization failed", {
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

function scheduleRestart(): void {
  if (settingsRestartTimer) clearTimeout(settingsRestartTimer);
  settingsRestartTimer = setTimeout(() => {
    settingsRestartTimer = null;
    void getClient()
      .restart()
      .catch((error: unknown) => {
        logger.error("Restart failed", {
          reason: error instanceof Error ? error.message : String(error),
        });
      });
  }, 250);
}

try {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
} catch {
  /* alarms may be unavailable */
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  getClient().ensureConnected();
});

chrome.runtime.onInstalled.addListener(() => {
  initialized = false;
  void initialize();
});

chrome.runtime.onStartup.addListener(() => {
  initialized = false;
  void initialize();
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const type = (message as { type?: unknown } | null)?.type;
  if (type === "RECONNECT") {
    getClient()
      .restart()
      .then(() => getStatus())
      .then((status) => sendResponse({ ok: true, status }))
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      });
    return true;
  }
  if (type === "GET_STATUS") {
    getStatus()
      .then((status) => sendResponse({ ok: true, status }))
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      });
    return true;
  }
  return false;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (SETTINGS_KEY in changes) {
    scheduleRestart();
  }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  getClient().sendEvent("TAB_ACTIVATED", {
    tabId: activeInfo.tabId,
    windowId: activeInfo.windowId,
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.status && !changeInfo.url && !changeInfo.title) return;
  getClient().sendEvent("TAB_UPDATED", {
    tabId,
    status: changeInfo.status ?? tab.status ?? null,
    url: changeInfo.url ?? null,
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  getClient().sendEvent("TAB_REMOVED", { tabId });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  getClient().sendEvent("WINDOW_FOCUSED", { windowId });
});

void initialize();
