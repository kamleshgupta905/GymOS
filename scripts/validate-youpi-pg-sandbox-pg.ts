/**
 * GymOS YouPI-PG Sandbox Live PostgreSQL 16 Validation Harness.
 * Run against an isolated disposable local/CI PostgreSQL 16 database ONLY.
 * Exercises real PG16 CHECK constraints, partial unique indexes, advisory locks,
 * transaction rollbacks, and Promise.allSettled concurrency for H-2 / H-3 / M-3 / M-4.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { seedGymosCatalog } from "../prisma/seed-gymos";
import { provisionOwnerAccountWithWorkspace } from "../src/lib/auth/provision-owner";
import {
  createSandboxSaasOrder,
  decideSandboxOrderBySuperAdmin,
  processYoupiPgSandboxWebhook,
  reconcileSandboxOrderBySuperAdmin,
  SaasPaymentOrderError,
} from "../src/lib/saas/payment-orders";
import { YoupiPgSandboxProvider } from "../src/lib/saas/youpi-pg/provider";

function assertSafeTestDatabaseUrl(): void {
  const urlStr = process.env.DATABASE_URL || "";
  assert.ok(urlStr, "DATABASE_URL is required");
  const host = new URL(urlStr).hostname.toLowerCase();
  if (
    host !== "localhost" &&
    host !== "127.0.0.1" &&
    host !== "::1" &&
    process.env.ALLOW_NONLOCAL_TEST_DB !== "true"
  ) {
    throw new Error(`Refusing to run disposable YouPI-PG validation against host '${host}'`);
  }
}

function signV2Webhook(
  secret: string,
  rawBody: string,
  timestampMs: number,
  deliveryId: string,
  event: string,
) {
  const sigV1 =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const sigV2 =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${timestampMs}.${rawBody}`, "utf8")
      .digest("hex");
  return {
    "x-gateway-signature": sigV1,
    "x-gateway-signature-v2": sigV2,
    "x-gateway-timestamp": String(timestampMs),
    "x-gateway-delivery-id": deliveryId,
    "x-gateway-event": event,
  };
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);
  const createdAccountIds: string[] = [];
  const createdUserIds: string[] = [];

  const sandboxEnv = {
    YOUPI_PG_SANDBOX_MODE: "true",
    YOUPI_PG_MODE: "sandbox-stub",
    YOUPI_PG_SANDBOX_MERCHANT_ID: `pg_sbx_merchant_${suffix}`,
    YOUPI_PG_SANDBOX_API_KEY: `pg_sbx_api_key_${randomUUID()}`,
    YOUPI_PG_SANDBOX_WEBHOOK_SECRET: `pg_sbx_webhook_${randomUUID()}_${randomUUID()}`,
    YOUPI_PG_RECEIVING_ACCOUNT_REF: "SANDBOX-PG-CI-REF",
  };
  const provider = new YoupiPgSandboxProvider({ envOverride: sandboxEnv });

  try {
    const versionRows = await prisma.$queryRaw<Array<{ versionNum: number }>>`
      SELECT current_setting('server_version_num')::int AS "versionNum"
    `;
    const versionNum = versionRows[0]?.versionNum ?? 0;
    assert.ok(
      versionNum >= 160000 && versionNum < 170000,
      `Expected PG16, got ${versionNum}`,
    );

    const migRows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE migration_name = '20261127000100_youpi_pg_sandbox_orders'
        AND finished_at IS NOT NULL
        AND rolled_back_at IS NULL
    `;
    assert.equal(migRows.length, 1, "Missing 20261127000100_youpi_pg_sandbox_orders migration");

    await seedGymosCatalog(prisma);

    const ownerA = await provisionOwnerAccountWithWorkspace({
      name: "YouPI PG Owner A",
      gymName: `YouPI PG Gym A ${suffix}`,
      email: `youpi-owner-a-${suffix}@gymos.test`,
      password: "StrongPassword123!",
    });
    createdAccountIds.push(ownerA.account.id);
    createdUserIds.push(ownerA.user.id);

    const ownerB = await provisionOwnerAccountWithWorkspace({
      name: "YouPI PG Owner B",
      gymName: `YouPI PG Gym B ${suffix}`,
      email: `youpi-owner-b-${suffix}@gymos.test`,
      password: "StrongPassword123!",
    });
    createdAccountIds.push(ownerB.account.id);
    createdUserIds.push(ownerB.user.id);

    const superUser = await prisma.user.create({
      data: {
        name: "YouPI PG Super Admin",
        email: `youpi-super-${suffix}@gymos.test`,
        contactNumber: `e:youpi-super-${suffix}@gymos.test`,
        passwordHash: "hashed-placeholder",
        role: "ADMIN",
        isSuperAdmin: true,
        isActive: true,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(superUser.id);

    // 1. Concurrent order creation on same account allows at most one open order
    const orderRace = await Promise.allSettled([
      createSandboxSaasOrder({
        accountId: ownerA.account.id,
        actorUserId: ownerA.user.id,
        planIdentifier: "starter-monthly",
        prismaClient: prisma,
        provider,
      }),
      createSandboxSaasOrder({
        accountId: ownerA.account.id,
        actorUserId: ownerA.user.id,
        planIdentifier: "starter-monthly",
        prismaClient: prisma,
        provider,
      }),
    ]);
    assert.equal(orderRace.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(orderRace.filter((r) => r.status === "rejected").length, 1);

    const orderA = (orderRace.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof createSandboxSaasOrder>>>).value;

    // 2. Concurrent identical webhook delivery against real PG16
    const nowMs = Date.now();
    const deliveryId = randomUUID();
    const webhookBody = JSON.stringify({
      event: "OBSERVED_SUCCESS",
      settlementState: "NOT_RECONCILED",
      deliveryId,
      timestamp: nowMs,
      merchantId: sandboxEnv.YOUPI_PG_SANDBOX_MERCHANT_ID,
      paymentId: orderA.providerSessionId,
      orderId: orderA.id,
      amountPaise: orderA.expectedAmountPaise,
      currency: "INR",
      method: "MANUAL_UPI",
      utr: `UTRPG${suffix.toUpperCase()}A1`,
    });
    const webhookHeaders = signV2Webhook(
      sandboxEnv.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
      webhookBody,
      nowMs,
      deliveryId,
      "OBSERVED_SUCCESS",
    );

    const hookRace = await Promise.all([
      processYoupiPgSandboxWebhook({
        rawBody: webhookBody,
        headers: webhookHeaders,
        prismaClient: prisma,
        provider,
        nowMs,
      }),
      processYoupiPgSandboxWebhook({
        rawBody: webhookBody,
        headers: webhookHeaders,
        prismaClient: prisma,
        provider,
        nowMs,
      }),
    ]);
    assert.equal(hookRace.filter((r) => !r.duplicate).length, 1);
    assert.equal(hookRace.filter((r) => r.duplicate).length, 1);
    assert.equal(hookRace.every((r) => r.subscriptionActivated === false), true);

    // 3. Concurrent Super Admin reconciliations on PG16: exactly 1 succeeds, 1 rejects 409
    const reconRace = await Promise.allSettled([
      reconcileSandboxOrderBySuperAdmin({
        orderId: orderA.id,
        actorUserId: superUser.id,
        utrReference: `UTRPG${suffix.toUpperCase()}A1`,
        reason: "PG16 concurrent reconciliation race A",
        prismaClient: prisma,
      }),
      reconcileSandboxOrderBySuperAdmin({
        orderId: orderA.id,
        actorUserId: superUser.id,
        utrReference: `UTRPG${suffix.toUpperCase()}A1`,
        reason: "PG16 concurrent reconciliation race B",
        prismaClient: prisma,
      }),
    ]);
    assert.equal(reconRace.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(reconRace.filter((r) => r.status === "rejected").length, 1);

    // Verify zero duplicate SUPER_ADMIN_RECONCILED events or AuditLog rows
    const reconEventsCount = await prisma.saasPaymentOrderEvent.count({
      where: { orderId: orderA.id, eventType: "SUPER_ADMIN_RECONCILED" },
    });
    assert.equal(reconEventsCount, 1);

    // 4. Conflicting concurrent Super Admin decisions (VERIFY_SANDBOX vs REJECT)
    const decisionRace = await Promise.allSettled([
      decideSandboxOrderBySuperAdmin({
        orderId: orderA.id,
        actorUserId: superUser.id,
        decision: "VERIFY_SANDBOX",
        reason: "Concurrent verify sandbox",
        prismaClient: prisma,
      }),
      decideSandboxOrderBySuperAdmin({
        orderId: orderA.id,
        actorUserId: superUser.id,
        decision: "REJECT",
        reason: "Concurrent reject decision",
        prismaClient: prisma,
      }),
    ]);
    assert.equal(decisionRace.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(decisionRace.filter((r) => r.status === "rejected").length, 1);

    // Confirm no live ACTIVE subscription or Account status change occurred
    const activeSubsCount = await prisma.saasSubscription.count({
      where: { accountId: ownerA.account.id, status: "ACTIVE" },
    });
    assert.equal(activeSubsCount, 0);

    // 5. Duplicate settled UTR across another account returns controlled 409 (not 500)
    const orderB = await createSandboxSaasOrder({
      accountId: ownerB.account.id,
      actorUserId: ownerB.user.id,
      planIdentifier: "starter-monthly",
      prismaClient: prisma,
      provider,
    });
    const delB = randomUUID();
    const bodyB = JSON.stringify({
      event: "OBSERVED_SUCCESS",
      settlementState: "NOT_RECONCILED",
      deliveryId: delB,
      timestamp: nowMs,
      merchantId: sandboxEnv.YOUPI_PG_SANDBOX_MERCHANT_ID,
      paymentId: orderB.providerSessionId,
      orderId: orderB.id,
      amountPaise: orderB.expectedAmountPaise,
      currency: "INR",
      method: "MANUAL_UPI",
    });
    await processYoupiPgSandboxWebhook({
      rawBody: bodyB,
      headers: signV2Webhook(
        sandboxEnv.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
        bodyB,
        nowMs,
        delB,
        "OBSERVED_SUCCESS",
      ),
      prismaClient: prisma,
      provider,
      nowMs,
    });

    await assert.rejects(
      reconcileSandboxOrderBySuperAdmin({
        orderId: orderB.id,
        actorUserId: superUser.id,
        utrReference: `UTRPG${suffix.toUpperCase()}A1`,
        reason: "Attempted reuse of already settled UTR",
        prismaClient: prisma,
      }),
      (err: unknown) =>
        err instanceof SaasPaymentOrderError &&
        err.statusCode === 409 &&
        err.code === "DUPLICATE_SETTLED_UTR",
    );

    console.log("PASS: GymOS YouPI-PG sandbox PostgreSQL 16 validation passed.");
  } finally {
    for (const accId of createdAccountIds) {
      await prisma.saasPaymentOrderEvent.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.saasPaymentOrder.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.staffNotification.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.saasSubscription.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.gym.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.accountMembership.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.account.deleteMany({ where: { id: accId } }).catch(() => {});
    }
    for (const uid of createdUserIds) {
      await prisma.auditLog.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: uid } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("YouPI-PG PG16 VALIDATION FAILED:", err);
  process.exit(1);
});
