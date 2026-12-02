// Run the SQL and session tests as ESM, matching the deployed worker and Baileys runtime.
import { build } from "esbuild";
import { cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
cpSync("node_modules/.prisma", "worker/node_modules/.prisma", {
  recursive: true,
});
await build({
  entryPoints: ["scripts/validate-whatsapp-worker.ts"],
  bundle: true,
  platform: "node",
  packages: "external",
  format: "esm",
  outfile: "worker/dist/validate.mjs",
});
const result = spawnSync(process.execPath, ["worker/dist/validate.mjs"], {
  stdio: "inherit",
  env: process.env,
});
process.exit(result.status ?? 1);
