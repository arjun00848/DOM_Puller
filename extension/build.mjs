import esbuild from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const outdir = join(root, "dist");
const watch = process.argv.includes("--watch");

const staticFiles = ["manifest.json", "popup.html"];

async function copyStatic() {
  await mkdir(outdir, { recursive: true });
  for (const file of staticFiles) {
    await copyFile(join(root, file), join(outdir, file));
  }
}

const options = {
  entryPoints: {
    background: join(root, "src/background/service-worker.ts"),
    "content-script": join(root, "src/content/content-script.ts"),
    popup: join(root, "src/popup/popup.ts"),
  },
  bundle: true,
  outdir,
  platform: "browser",
  target: ["chrome110"],
  format: "iife",
  sourcemap: true,
  logLevel: "info",
  legalComments: "none",
};

await copyStatic();

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
  console.log("Watching extension sources...");
} else {
  await esbuild.build(options);
  console.log("Extension build complete -> extension/dist");
}
