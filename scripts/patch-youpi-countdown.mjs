/** Small, fail-closed hotfix for the independently hosted YouPI gateway. No vendor bundle. */
import { readFileSync, writeFileSync, renameSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const countdownFunction = `function runCountdown(seconds, onTick, onDone, _serverExpiresAt) {
      // GYMOS_SERVER_TIME_COUNTDOWN_V1: API remaining seconds, monotonic browser time.
      // A wrong wall clock must never terminate a server payment session.
      const parsedSeconds = Number(seconds);
      const remainingSeconds = Number.isFinite(parsedSeconds) ? Math.max(0, parsedSeconds) : 0;
      const targetTime = performance.now() + remainingSeconds * 1000;
      if (countdownTimer && _activeCountdownTargetTime !== null && Math.abs(_activeCountdownTargetTime - targetTime) <= 1500) return;
      _activeCountdownTargetTime = targetTime;
      if (countdownTimer) clearInterval(countdownTimer);
      const calcRemaining = () => Math.max(0, Math.ceil((targetTime - performance.now()) / 1000));
      const doTick = sec => {
        onTick(sec);
        document.querySelectorAll('.ypg-banner-running-timer').forEach(el => { el.textContent = formatTime(sec); });
      };
      doTick(calcRemaining());
      countdownTimer = setInterval(() => {
        const remaining = calcRemaining();
        doTick(remaining);
        if (remaining <= 0) {
          clearInterval(countdownTimer);
          countdownTimer = null;
          _activeCountdownTargetTime = null;
          if (onDone) onDone();
        }
      }, 1000);
    }`;

export const earlyExpiryGuard = `
      // GYMOS_SERVER_EXPIRY_GUARD_V1: only the server deadline can expire a QR.
      const serverDeadline = session.expiresAt?.getTime();
      if (!Number.isFinite(serverDeadline) || Date.now() < serverDeadline) {
        HttpServer.json(res, 409, {
          error: 'SESSION_NOT_EXPIRED',
          status: session.status,
          timeRemainingSeconds: Number.isFinite(serverDeadline) ? Math.max(0, Math.ceil((serverDeadline - Date.now()) / 1000)) : null
        });
        return;
      }
`;

export function patchCountdown(source) {
  if (source.includes("GYMOS_SERVER_TIME_COUNTDOWN_V1")) return source;
  const start = source.indexOf("function runCountdown(seconds, onTick, onDone, targetExpiresAt) {");
  const end = source.indexOf("    function renderMethodSelectorBar(data) {", start);
  if (start < 0 || end <= start) throw new Error("Unsupported gateway countdown; no files changed");
  const original = source.slice(start, end);
  if (!original.includes("targetTime - Date.now()")) throw new Error("Unexpected gateway countdown implementation");
  let next = source.slice(0, start) + countdownFunction + "\n\n" + source.slice(end);
  // Countdown completion refreshes authoritative state; it never requests expiry.
  const expiryRequest = /^\s*fetch\(`\$\{API_BASE\}\/api\/v1\/checkout\/\$\{PAYMENT_ID\}\/expire`, \{ method: 'POST'(?:, headers: getApiHeaders\(\))? \}\)\.catch\(\(\) => \{ \}\);\r?\n/gm;
  const requests = next.match(expiryRequest) ?? [];
  if (requests.length !== 4) throw new Error("Unexpected client expiry calls; no files changed");
  next = next.replace(expiryRequest, "");
  return next;
}

export function patchExpiryRoute(source) {
  if (source.includes("GYMOS_SERVER_EXPIRY_GUARD_V1")) return source;
  const start = source.indexOf("// POST /api/v1/checkout/:id/expire (Explicit Client Expiry Trigger)");
  const end = source.indexOf("// POST /api/v1/checkout/:id/trigger-hook", start);
  if (start < 0 || end <= start) throw new Error("Unsupported gateway expiry route; no files changed");
  let route = source.slice(start, end);
  const active = "if (session.status === PaymentStatus.ACTIVE) {";
  if (route.split(active).length !== 2) throw new Error("Unexpected expiry state guard");
  if (route.split("status: PaymentStatus.EXPIRED\n").length !== 2) throw new Error("Unexpected expiry response");
  route = route.replace(active, active + earlyExpiryGuard);
  route = route.replace("status: PaymentStatus.EXPIRED\n", "status: session.status === PaymentStatus.ACTIVE ? PaymentStatus.EXPIRED : session.status\n");
  return source.slice(0, start) + route + source.slice(end);
}

export function applyGatewayPatch(root, { apply = false } = {}) {
  const files = [
    ["apps/checkout-portal/public/js/checkout.js", patchCountdown],
    ["apps/checkout-portal/src/views/checkout.html", patchCountdown],
    ["apps/payment-api/src/routes/checkout.routes.js", patchExpiryRoute],
  ];
  // Validate every source before writing any file. Backups preserve rollback and mode.
  const pending = files.map(([name, patch]) => {
    const path = resolve(root, name);
    const before = readFileSync(path, "utf8");
    return { name, path, before, after: patch(before), mode: statSync(path).mode };
  });
  for (const file of pending) {
    const changed = file.before !== file.after;
    if (apply && changed) {
      const hash = createHash("sha256").update(file.before).digest("hex");
      writeFileSync(`${file.path}.gymos-before-${hash}`, file.before, { mode: file.mode, flag: "wx" });
      writeFileSync(`${file.path}.gymos-pending`, file.after, { mode: file.mode, flag: "wx" });
      renameSync(`${file.path}.gymos-pending`, file.path);
    }
    console.log(JSON.stringify({ file: file.name, changed, applied: apply && changed, sha256: createHash("sha256").update(file.after).digest("hex") }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2];
  if (!root || process.argv.slice(3).some(arg => arg !== "--apply")) throw new Error("Usage: node patch-youpi-countdown.mjs GATEWAY_ROOT [--apply]");
  applyGatewayPatch(root, { apply: process.argv.includes("--apply") });
}
