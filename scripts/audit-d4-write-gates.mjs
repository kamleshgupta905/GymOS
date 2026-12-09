#!/usr/bin/env node
/**
 * GymOS Phase D4 Audit Gate (Strict):
 * Verifies every mutating API route (and its direct domain handler / tenancy barrel)
 * enforces D4 trial/subscription write entitlement, or is explicitly classified
 * under an exempt category (AUTHENTICATION, BILLING, PAYMENT_SUBMISSION, SUPPORT,
 * SUPER_ADMIN_FINANCIAL_ACTION, READ_ONLY signed-url, DEPRECATED_410).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(root, "src/app/api");

const EXEMPT_EXACT_ROUTES = new Set([
  "src/app/api/auth/admin-recovery/route.ts",
  "src/app/api/auth/change-password/route.ts",
  "src/app/api/auth/oauth-onboarding/route.ts",
  "src/app/api/auth/password-reset/route.ts",
  "src/app/api/auth/signup/route.ts",
  "src/app/api/oauth/token/route.ts",
  // Member auth, consent opt-out and inbox preferences stay available after SaaS expiry.
  "src/app/api/member/session/route.ts",
  "src/app/api/member/activate/route.ts",
  "src/app/api/member/preferences/route.ts",
  "src/app/api/member/notifications/route.ts",
  "src/app/api/member/otp/send/route.ts",
  "src/app/api/member/otp/verify/route.ts",
  "src/app/api/notifications/inbox/route.ts",
  "src/app/api/storage/signed-url/route.ts",
  "src/app/api/health/route.ts",
  "src/app/api/cron/daily-overdue-report/route.ts",
  "src/app/api/webhooks/payluma/route.ts",
  "src/app/api/webhooks/razorpay/route.ts",
  "src/app/api/webhooks/youpi-pg/route.ts",
]);

const EXEMPT_PREFIXES = [
  "src/app/api/saas/",
  "src/app/api/platform/",
];

const GUARD_PATTERN =
  /requireAuthorizedGymContext|requireApiGymId|createApiHandler|enforceGymWriteEntitlement|enforceAccountOperation|requireActiveSessionWriteAccess|assertServerActionEntitlement|getGymContext|uploadMemberPhotoService|deleteMemberPhotoService|uploadGymLogoService|deleteGymLogoService/;

function walk(dir, filterFn, acc = []) {
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (fs.statSync(abs).isDirectory()) {
      walk(abs, filterFn, acc);
    } else if (filterFn(name, abs)) {
      acc.push(abs);
    }
  }
  return acc;
}

function resolveImportCandidates(spec, fromFile) {
  if (spec.startsWith("@/")) {
    const base = path.join(root, "src", spec.slice(2));
    return [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
  }
  if (spec.startsWith("./")) {
    const base = path.join(path.dirname(fromFile), spec);
    return [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
  }
  return [];
}

function hasGuardWithinHops(absFile, maxDepth = 2, depth = 0) {
  if (depth > maxDepth || !fs.existsSync(absFile)) return false;
  const src = fs.readFileSync(absFile, "utf8");
  if (GUARD_PATTERN.test(src)) return true;

  for (const match of src.matchAll(/from\s+["']([^"']+)["']/g)) {
    const spec = match[1];
    // Only follow route -> domain handlers or tenancy barrel re-exports
    if (depth === 0 && !spec.startsWith("@/domains/")) continue;
    if (depth >= 1 && !spec.includes("tenancy") && !spec.startsWith("./")) continue;
    for (const c of resolveImportCandidates(spec, absFile)) {
      if (hasGuardWithinHops(c, maxDepth, depth + 1)) return true;
    }
  }
  return false;
}

const uncoveredRoutes = [];
for (const abs of walk(apiDir, (n) => n === "route.ts").sort()) {
  const rel = path.relative(root, abs).replace(/\\/g, "/");
  const src = fs.readFileSync(abs, "utf8");
  if (!/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/.test(src)) continue;
  if (EXEMPT_EXACT_ROUTES.has(rel)) continue;
  if (EXEMPT_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue;

  if (!hasGuardWithinHops(abs, 2)) {
    uncoveredRoutes.push(rel);
  }
}

const uncoveredActions = [];
// Authenticated cache refresh performs no business-data writes and remains
// available to owners whose workspace is read-only after subscription expiry.
const readOnlyActions = new Map([["src/app/actions.ts", new Set(["revalidateDashboard"])]]);
for (const abs of walk(path.join(root, "src"), (n) => n.endsWith(".ts") || n.endsWith(".tsx")).sort()) {
  const src = fs.readFileSync(abs, "utf8");
  if (!/^["']use server["']/.test(src.trimStart())) continue;
  if (!GUARD_PATTERN.test(src)) {
    const rel = path.relative(root, abs).replace(/\\/g, "/");
    const exports = [...src.matchAll(/export\s+async\s+function\s+(\w+)/g)].map((match) => match[1]);
    if (exports.length && exports.every((name) => readOnlyActions.get(rel)?.has(name))) continue;
    uncoveredActions.push(rel);
  }
}

if (uncoveredRoutes.length > 0 || uncoveredActions.length > 0) {
  console.error(
    `Phase D4 strict audit: ${uncoveredRoutes.length} route(s), ${uncoveredActions.length} server action(s) missing D4 guard:`,
  );
  uncoveredRoutes.forEach((r) => console.error(`  [ROUTE] ${r}`));
  uncoveredActions.forEach((a) => console.error(`  [ACTION] ${a}`));
  process.exit(1);
}

console.log("Phase D4 strict entitlement audit passed: all mutating routes and server actions are covered.");
