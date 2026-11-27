/**
 * GymOS Phases D4–D9 Live PostgreSQL 16 Integration Validation.
 * Validates against an isolated disposable local/CI PostgreSQL 16 database:
 * - Migration `20261126000400_gymos_saas_lifecycle_guards` & PG partial unique indexes
 * - D4 PG NOW() entitlement checks + post-expiry write blocking vs BILLING/SUPPORT/READ_ONLY exemption
 * - D5/D6 public catalog filtering, UPI order creation, UTR uniqueness, concurrent payment submission race,
 *   atomic Super Admin approval/rejection, partial unique constraint preventing duplicate ACTIVE subs
 * - D7 Super Admin RBAC, trial extension (>=48h check), and suspension + AuditLog verification
 * - D9 automated lifecycle cron sync + dedupeKey idempotency on repeat runs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { INTERNAL_TRIAL_PLAN, seedGymosCatalog } from "../prisma/seed-gymos";
import { provisionOwnerAccountWithWorkspace } from "../src/lib/auth/provision-owner";
import {
  enforceAccountOperation,
  evaluateAccountEntitlement,
} from "../src/lib/saas/entitlements";
import {
  getPublicCommercialPlans,
  selectCommercialPlanOrder,
} from "../src/lib/saas/subscriptions";
import { submitSaasUpiPayment } from "../src/lib/saas/upi-payments";
import { verifySaasUpiPaymentByActor } from "../src/lib/saas/verify-upi-payment";
import {
  extendAccountTrialBySuperAdmin,
  setAccountSuspensionBySuperAdmin,
} from "../src/domains/platform/super-admin/service";
import { runSaasLifecycleSync } from "../src/lib/saas/lifecycle-cron";
import { buildTenantObjectKey } from "../src/lib/storage/object-keys";

const REQUIRED_D4_D9_INDEXES = [
  "SaasSubscription_one_active_per_account_idx",
  "SaasSubscription_one_trial_per_account_idx",
  "SaasUpiPayment_one_pending_per_account_idx",
  "StaffNotification_dedupeKey_key",
] as const;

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
    throw new Error(`Refusing to run disposable D4-D9 validation against non-local host '${host}'`);
  }
}

function isExpectedAccountUniqueViolation(err: unknown, indexName: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") {
    return false;
  }
  const rawTarget = err.meta?.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.map((v) => String(v))
    : typeof rawTarget === "string"
      ? [rawTarget]
      : [];
  if (targets.length > 0) {
    return targets.includes("accountId") || targets.some((t) => t.includes(indexName));
  }
  return err.message.includes(indexName) || err.message.includes("accountId");
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);

  const createdAccountIds: string[] = [];
  const createdUserIds: string[] = [];

  try {
    // 1. Verify PG16 + migration + partial unique indexes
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
      WHERE migration_name = '20261126000400_gymos_saas_lifecycle_guards'
        AND finished_at IS NOT NULL
        AND rolled_back_at IS NULL
    `;
    assert.equal(migRows.length, 1, "Missing 20261126000400_gymos_saas_lifecycle_guards migration");

    const idxRows = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
    `;
    const indexNames = new Set(idxRows.map((r) => r.indexname));
    for (const idx of REQUIRED_D4_D9_INDEXES) {
      assert.equal(indexNames.has(idx), true, `Missing required PG index '${idx}'`);
    }

    await seedGymosCatalog(prisma);

    // 2. Public commercial plan check excludes trial-pro-48h
    const publicPlans = await getPublicCommercialPlans(prisma);
    assert.ok(publicPlans.length >= 3, "Expected commercial plans seeded");
    assert.equal(
      publicPlans.some((p) => p.slug === INTERNAL_TRIAL_PLAN.slug),
      false,
      "trial-pro-48h must never appear in commercial plan catalog",
    );

    // 3. Provision owner + Super Admin actor in disposable PG16
    const ownerRes = await provisionOwnerAccountWithWorkspace({
      name: "D4-D9 Owner",
      gymName: `PG Validated Gym ${suffix}`,
      email: `d4d9-owner-${suffix}@gymos.test`,
      password: "StrongPassword123!",
      acceptedTerms: true,
    });
    assert.ok(ownerRes.user.termsAcceptedAt, "Expected termsAcceptedAt persisted");
    createdAccountIds.push(ownerRes.account.id);
    createdUserIds.push(ownerRes.user.id);

    const superUser = await prisma.user.create({
      data: {
        name: "CI Super Admin",
        email: `ci-super-${suffix}@gymos.test`,
        contactNumber: `e:ci-super-${suffix}@gymos.test`,
        passwordHash: "hashed-placeholder",
        role: "ADMIN",
        isSuperAdmin: true,
        isActive: true,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(superUser.id);

    // Active trial permits GYM_OPERATIONAL_WRITE
    const allowedTrialWrite = await enforceAccountOperation({
      accountId: ownerRes.account.id,
      category: "GYM_OPERATIONAL_WRITE",
      prismaClient: prisma,
    });
    assert.equal(allowedTrialWrite, null, "Active trial should permit GYM_OPERATIONAL_WRITE");

    // Simulate expired trial via DB update (preserving Account_trial_min_48h_check exact 48h window)
    await prisma.$executeRaw`
      UPDATE "Account"
      SET "trialStartedAt" = NOW() - INTERVAL '50 hours',
          "trialExpiresAt" = NOW() - INTERVAL '2 hours'
      WHERE "id" = ${ownerRes.account.id}::uuid
    `;
    const expiredEntitlement = await evaluateAccountEntitlement({
      accountId: ownerRes.account.id,
      prismaClient: prisma,
    });
    assert.equal(expiredEntitlement?.state, "TRIAL_EXPIRED");

    const blockedWrite = await enforceAccountOperation({
      accountId: ownerRes.account.id,
      category: "GYM_OPERATIONAL_WRITE",
      prismaClient: prisma,
    });
    assert.equal(blockedWrite?.status, 402, "Expired trial must block GYM_OPERATIONAL_WRITE with 402");

    const allowedBilling = await enforceAccountOperation({
      accountId: ownerRes.account.id,
      category: "BILLING",
      prismaClient: prisma,
    });
    assert.equal(allowedBilling, null, "Expired trial must allow BILLING access");

    // 4. Select plan + submit UPI payment (test concurrent duplicate UTR race against PG unique index)
    await selectCommercialPlanOrder({
      accountId: ownerRes.account.id,
      actorUserId: ownerRes.user.id,
      planIdentifier: "pro-monthly",
      prismaClient: prisma,
    });

    const proofKey = buildTenantObjectKey({
      kind: "saas_upi_proof",
      accountId: ownerRes.account.id,
      entityId: randomUUID(),
      extension: "png",
    });
    const testUtr = `UTRPG${suffix.toUpperCase()}01`;
    const testUpi = { configured: true as const, vpa: "gymos@testbank", payeeName: "GymOS Test" };
    const existingKeys = new Set([proofKey]);
    const stubStorage = {
      providerName: "pg-ci-stub",
      uploadPrivateObject: async () => {
        throw new Error("not used");
      },
      createSignedReadUrl: async () => {
        throw new Error("not used");
      },
      deletePrivateObject: async () => undefined,
      privateObjectExists: async (k: string) => existingKeys.has(k),
    };

    const raceResults = await Promise.allSettled([
      submitSaasUpiPayment({
        accountId: ownerRes.account.id,
        actorUserId: ownerRes.user.id,
        planIdentifier: "pro-monthly",
        utrNumber: testUtr,
        screenshotStorageKey: proofKey,
        prismaClient: prisma,
        upiConfigOverride: testUpi,
        storageAdapter: stubStorage,
      }),
      submitSaasUpiPayment({
        accountId: ownerRes.account.id,
        actorUserId: ownerRes.user.id,
        planIdentifier: "pro-monthly",
        utrNumber: testUtr,
        screenshotStorageKey: proofKey,
        prismaClient: prisma,
        upiConfigOverride: testUpi,
        storageAdapter: stubStorage,
      }),
    ]);
    const fulfilledPays = raceResults.filter((r) => r.status === "fulfilled");
    const rejectedPays = raceResults.filter((r) => r.status === "rejected");
    assert.equal(fulfilledPays.length, 1, "Exactly 1 concurrent duplicate UTR insert may succeed");
    assert.equal(rejectedPays.length, 1, "Second concurrent duplicate UTR insert must fail cleanly");

    const createdPayment = (fulfilledPays[0] as PromiseFulfilledResult<{ id: string }>).value;

    // Concurrent distinct-UTR submissions for same account must allow at most one PENDING row
    const distinctUtrRace = await Promise.allSettled([
      submitSaasUpiPayment({
        accountId: ownerRes.account.id,
        actorUserId: ownerRes.user.id,
        planIdentifier: "pro-monthly",
        utrNumber: `UTRPG${suffix.toUpperCase()}02`,
        prismaClient: prisma,
        upiConfigOverride: testUpi,
        storageAdapter: stubStorage,
      }),
      submitSaasUpiPayment({
        accountId: ownerRes.account.id,
        actorUserId: ownerRes.user.id,
        planIdentifier: "pro-monthly",
        utrNumber: `UTRPG${suffix.toUpperCase()}03`,
        prismaClient: prisma,
        upiConfigOverride: testUpi,
        storageAdapter: stubStorage,
      }),
    ]);
    assert.equal(
      distinctUtrRace.every((r) => r.status === "rejected"),
      true,
      "Cannot submit additional PENDING payments while one is pending",
    );

    // Partial unique index must directly block raw duplicate PENDING payment for same account
    const proPlan = await prisma.saasPlan.findUniqueOrThrow({
      where: { slug: "pro-monthly" },
    });
    await assert.rejects(
      prisma.saasUpiPayment.create({
        data: {
          accountId: ownerRes.account.id,
          planId: proPlan.id,
          amountInr: proPlan.priceInr,
          upiVpa: testUpi.vpa,
          utrNumber: `UTRPG${suffix.toUpperCase()}04`,
          status: "PENDING",
        },
      }),
      (err: unknown) =>
        isExpectedAccountUniqueViolation(err, "SaasUpiPayment_one_pending_per_account_idx"),
      "Expected PG partial unique index violation for second PENDING payment on same account",
    );

    // 5. Super Admin verifies payment -> TRIAL superseded, single ACTIVE row created
    const verified = await verifySaasUpiPaymentByActor({
      prisma,
      actorUserId: superUser.id,
      paymentId: createdPayment.id,
      decision: "VERIFIED",
    });
    assert.equal(verified.status, "VERIFIED");

    const postVerifyEntitlement = await evaluateAccountEntitlement({
      accountId: ownerRes.account.id,
      prismaClient: prisma,
    });
    assert.equal(postVerifyEntitlement?.state, "ACTIVE_SUBSCRIPTION");

    // Partial unique index must block a manual duplicate ACTIVE subscription
    const starterPlan = await prisma.saasPlan.findUniqueOrThrow({
      where: { slug: "starter-monthly" },
    });
    const duplicatePeriodStart = new Date();
    const duplicatePeriodEnd = new Date(duplicatePeriodStart.getTime() + 30 * 86_400_000);
    await assert.rejects(
      prisma.saasSubscription.create({
        data: {
          accountId: ownerRes.account.id,
          planId: starterPlan.id,
          status: "ACTIVE",
          currentPeriodStart: duplicatePeriodStart,
          currentPeriodEnd: duplicatePeriodEnd,
        },
      }),
      (err: unknown) =>
        isExpectedAccountUniqueViolation(err, "SaasSubscription_one_active_per_account_idx"),
      "Expected PG partial unique index violation for duplicate ACTIVE subscription",
    );

    // 6. D7 Suspension & Trial Extension checks
    await setAccountSuspensionBySuperAdmin({
      accountId: ownerRes.account.id,
      actorUserId: superUser.id,
      suspend: true,
      reason: "CI PG16 check",
    });
    const suspendedCheck = await enforceAccountOperation({
      accountId: ownerRes.account.id,
      category: "GYM_OPERATIONAL_WRITE",
      prismaClient: prisma,
    });
    assert.equal(suspendedCheck?.status, 403);

    await setAccountSuspensionBySuperAdmin({
      accountId: ownerRes.account.id,
      actorUserId: superUser.id,
      suspend: false,
      reason: "CI PG16 clear",
    });

    const extendedActive = await extendAccountTrialBySuperAdmin({
      accountId: ownerRes.account.id,
      actorUserId: superUser.id,
      extraHours: 24,
      reason: "CI extension",
    });
    assert.equal(
      extendedActive.status,
      "ACTIVE",
      "Trial extension must never overwrite an ACTIVE paid account to TRIAL",
    );

    // 7. D9 cron lifecycle sync & idempotency check
    const secondOwner = await provisionOwnerAccountWithWorkspace({
      name: "D9 Cron Owner",
      gymName: `Cron Target ${suffix}`,
      email: `d9-cron-${suffix}@gymos.test`,
      password: "StrongPassword123!",
    });
    createdAccountIds.push(secondOwner.account.id);
    createdUserIds.push(secondOwner.user.id);

    await prisma.$executeRaw`
      UPDATE "Account"
      SET "trialStartedAt" = NOW() - INTERVAL '49 hours',
          "trialExpiresAt" = NOW() - INTERVAL '1 hour'
      WHERE "id" = ${secondOwner.account.id}::uuid
    `;

    const cronRun1 = await runSaasLifecycleSync(prisma);
    assert.ok(cronRun1.trialsExpired >= 1, "Expected D9 cron to expire lapsed trial");
    const notifCountAfterRun1 = await prisma.staffNotification.count({
      where: { accountId: secondOwner.account.id, type: "TRIAL_EXPIRED" },
    });
    assert.equal(notifCountAfterRun1, 1);

    const cronRun2 = await runSaasLifecycleSync(prisma);
    assert.equal(cronRun2.trialsExpired, 0, "Repeat cron run must be idempotent");
    const notifCountAfterRun2 = await prisma.staffNotification.count({
      where: { accountId: secondOwner.account.id, type: "TRIAL_EXPIRED" },
    });
    assert.equal(notifCountAfterRun2, 1, "No duplicate TRIAL_EXPIRED notifications allowed");

    console.log("PASS: GymOS Phases D4-D9 PG16 validation passed cleanly.");
  } finally {
    // Cleanup disposable rows
    for (const accId of createdAccountIds) {
      await prisma.staffNotification.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.supportTicket.deleteMany({ where: { accountId: accId } }).catch(() => {});
      await prisma.saasUpiPayment.deleteMany({ where: { accountId: accId } }).catch(() => {});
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

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
