import { rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const dir of ["shared/dist", "server/dist", "extension/dist", "coverage"]) {
  const target = join(root, dir);
  if (existsSync(target)) {
    await rm(target, { recursive: true, force: true });
    console.log(`removed ${dir}`);
  }
}
