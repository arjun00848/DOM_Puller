import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

const logger = createLogger("print-token");

async function main(): Promise<void> {
  const config = await loadConfig(logger);
  process.stdout.write(`${config.token}\n`);
  logger.info("Token ready", {
    tokenPath: config.tokenPath,
    generated: config.tokenGenerated,
  });
}

void main().catch((error: unknown) => {
  logger.error("Failed to resolve token", {
    reason: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
});
