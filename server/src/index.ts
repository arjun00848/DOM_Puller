import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SERVER_NAME, SERVER_VERSION } from "@bridge/shared";
import { loadConfig, type ServerConfig } from "./config.js";
import { createMcpServer } from "./mcp/server.js";
import { createLogger } from "./logger.js";
import { BridgeWebSocketServer } from "./websocket/websocket-server.js";
import { ConnectionManager } from "./websocket/connection-manager.js";
import { RequestRouter } from "./websocket/request-router.js";

const logger = createLogger("main");

async function main(): Promise<void> {
  let config: ServerConfig;
  try {
    config = await loadConfig(logger);
  } catch (error) {
    logger.error("Failed to load configuration", {
      reason: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
    return;
  }

  logger.info("Starting browser context bridge", {
    server: SERVER_NAME,
    version: SERVER_VERSION,
    socket: `ws://${config.host}:${config.port}`,
    tokenPath: config.tokenPath,
    writeMode: config.allowWrite ? "enabled" : "read-only",
  });

  if (config.allowWrite) {
    logger.warn(
      "Write capabilities ENABLED (BRIDGE_ALLOW_WRITE=true). The agent can click, type, press keys, and scroll in your browser.",
    );
  }

  const connections = new ConnectionManager(logger, config.requestTimeoutMs);
  const router = new RequestRouter(
    connections,
    logger,
    config.requestTimeoutMs,
    config.allowWrite,
  );
  const wsServer = new BridgeWebSocketServer(config, connections, logger);

  try {
    await wsServer.start();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (reason.includes("EADDRINUSE")) {
      logger.error("WebSocket port is already in use", {
        port: config.port,
        hint: "Stop the other process or set BRIDGE_PORT to a different port.",
      });
    } else {
      logger.error("Failed to start WebSocket server", { reason });
    }
    process.exitCode = 1;
    return;
  }

  logger.info("Pairing token (paste into the extension popup)", {
    token: config.token,
    tokenPath: config.tokenPath,
    generated: config.tokenGenerated,
  });

  const mcpServer = createMcpServer({
    router,
    getRecentEvents: (limit) => wsServer.getRecentEvents(limit),
  });

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  logger.info("MCP server ready over stdio", {
    wsUrl: `ws://${config.host}:${wsServer.port}`,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Shutting down", { signal });
    try {
      await mcpServer.close();
    } catch {
      /* ignore */
    }
    try {
      await wsServer.stop();
    } catch {
      /* ignore */
    }
    connections.clear();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  process.stdin.on("end", () => void shutdown("stdin-end"));
  process.stdin.on("close", () => void shutdown("stdin-close"));
}

void main().catch((error: unknown) => {
  logger.error("Unhandled fatal error", {
    reason: error instanceof Error ? error.stack ?? error.message : String(error),
  });
  process.exitCode = 1;
});
