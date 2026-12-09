/** Run after a successful app build and before Vercel publishes production. */
import { provisionWorkerDatabase } from "./provision-worker-database.mjs";
import { provisionPlatformAdministrator } from "./provision-platform-administrator.mjs";
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

if (process.env.VERCEL_ENV !== "production") {
  console.log("Database release skipped outside production.");
  process.exit(0);
}
if (process.env.GYMOS_APPLY_REVIEWED_MIGRATIONS !== "1") {
  throw new Error("Production release requires GYMOS_APPLY_REVIEWED_MIGRATIONS=1 in production settings.");
}
// Match the application's existing URL normalization for pasted Vercel values.
function normalized(value) { return value?.trim().replace(/\\n$/g, "").replace(/\n$/g, ""); }
const url = normalized(process.env.DIRECT_DATABASE_URL);
if (!url) throw new Error("DIRECT_DATABASE_URL is required for the migration release.");
process.env.DIRECT_DATABASE_URL = url;
process.env.DATABASE_URL = normalized(process.env.DATABASE_URL);
const approved = new Set([
  "20261202000300_retire_one_rupee_trial",
  "20261202000400_whatsapp_linked_device",
  "20261202000500_private_application_tables",
  "20261203000100_member_qr_attendance",
  "20261128000100_youpi_member_payment_transactions",
  "20261202000100_member_worker_foundation",
  "20261202000200_member_notifications",
  "20261204000100_yearly_plans_and_trial_limits",
  "20261209000100_allow_payluma_provider",
]);
const local = readdirSync(new URL("../prisma/migrations/", import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const db = new PrismaClient({ datasources: { db: { url } } });
const foreignKeys = () => db.$queryRawUnsafe(`
  SELECT c.conname AS name, c.conrelid::regclass::text AS relation,
         pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE n.nspname = current_schema() AND c.contype = 'f'
  ORDER BY relation, name
`);
function runPrisma(args) {
  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
    env: process.env, stdio: "inherit", timeout: 180000,
  });
  if (result.error || result.status !== 0) throw new Error(`Prisma ${args.join(" ")} failed; production publication stopped.`);
}
try {
  const [history] = await db.$queryRawUnsafe(`SELECT to_regclass('"_prisma_migrations"')::text AS name`);
  if (!history?.name) throw new Error("Migration history is missing. Refusing to baseline or modify this database automatically.");
  const rows = await db.$queryRawUnsafe(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`);
  if (rows.some(row => !row.finished_at && !row.rolled_back_at)) throw new Error("Unresolved migration exists; inspect it before release.");
  const applied = new Set(rows.filter(row => row.finished_at && !row.rolled_back_at).map(row => row.migration_name));
  if ([...applied].some(name => !local.includes(name))) throw new Error("Database migration history contains an unknown migration; refusing release.");
  const pending = local.filter(name => !applied.has(name));
  console.log(`Pending migration names: ${pending.join(", ") || "none"}`);
  if (pending.some(name => !approved.has(name))) throw new Error("Unreviewed earlier migrations are pending; refusing release.");
  console.log(`Reviewed migrations pending: ${pending.join(", ") || "none"}`);
  if (process.argv.includes("--check")) {
    console.log("Read-only production migration preflight passed.");
  } else {
  const before = await foreignKeys();
  runPrisma(["migrate", "deploy"]);
  runPrisma(["migrate", "status"]);
  const after = await foreignKeys();
  const definitions = new Set(after.map(row => JSON.stringify(row)));
  if (before.some(row => !definitions.has(JSON.stringify(row)))) throw new Error("An existing foreign key changed; production publication stopped. Retain additive tables and investigate.");
  for (const table of ["MemberIdentity", "MemberNotification", "OutboundWhatsAppMessage", "WhatsAppAuthKey", "MemberAttendanceRequest"]) {
    const [record] = await db.$queryRawUnsafe("SELECT to_regclass($1)::text AS name", `"${table}"`);
    if (!record?.name) throw new Error(`Required table ${table} is missing; production publication stopped.`);
  }
  await provisionWorkerDatabase(url);
  await provisionPlatformAdministrator(url);
  if (process.env.GYMOS_PLATFORM_ADMIN_EMAIL && process.env.GYMOS_PROVISION_PLATFORM_ADMIN === "1") {
    const checked = spawnSync(process.execPath, ["--import", "tsx", "-e", 'const { getYoupiAndroidPairing } = require("./src/lib/saas/youpi-pg/provider.ts"); getYoupiAndroidPairing().then(() => console.log("Gateway administrator connection and private phone pairing verified.")).catch(() => { console.error("Gateway administrator pairing check failed; publication stopped."); process.exitCode=1; });'], {env:process.env,stdio:"inherit",timeout:20000});
    if (checked.error || checked.status !== 0) throw new Error("Payment gateway pairing must be verified before publishing the phone setup.");
  }
  console.log(`Production database ready; ${before.length} existing foreign keys preserved.`);
  }
} catch (error) {
  // Do not print client errors, connection URLs or credentials.
  console.error(error instanceof Error && !error.message.includes("prisma.")
    ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    : "Database release check failed. Inspect migration status through the configured provider.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
