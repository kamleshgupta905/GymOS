/**
 * GymOS Phase 2 Real PostgreSQL Validation Harness (Steps 2-5 + RateLimitBucket).
 * Runs ONLY against a disposable local or CI PostgreSQL database.
 * Aborts immediately if DATABASE_URL points to a non-local host unless ALLOW_NONLOCAL_TEST_DB=true.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { seedGymosCatalog } from "../prisma/seed-gymos";
import {
  checkPostgresRateLimit,
  cleanupExpiredRateLimits,
} from "../src/lib/middleware/pg-rate-limit";
import {
  SaasBillingAuthError,
  SaasBillingConflictError,
  verifySaasUpiPaymentByActor,
} from "../src/lib/saas/verify-upi-payment";

function assertSafeTestDatabaseUrl(): void {
  const urlStr = process.env.DATABASE_URL || "";
  assert.ok(urlStr, "DATABASE_URL is required");
  const parsed = new URL(urlStr);
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!isLocal && process.env.ALLOW_NONLOCAL_TEST_DB !== "true") {
    throw new Error(
      `Refusing to run disposable validation tests against non-local host '${host}'.`,
    );
  }
}

async function expectDbFailure(fn: () => Promise<unknown>, label: string): Promise<void> {
  let failed = false;
  try {
    await fn();
  } catch {
    failed = true;
  }
  assert.equal(failed, true, `Expected database rejection for: ${label}`);
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();

  try {
    await prisma.$queryRaw`SELECT 1`;
    await seedGymosCatalog(prisma);

    // -------------------------------------------------------------------------
    // STEP 2: Migration Backfill & Defaults Verification
    // -------------------------------------------------------------------------
    const accA = await prisma.account.create({
      data: { name: `Validation Account A ${randomUUID().slice(0, 8)}` },
    });
    assert.equal(accA.status, "TRIAL", "New SaaS account must default to TRIAL");

    const accB = await prisma.account.create({
      data: { name: `Validation Account B ${randomUUID().slice(0, 8)}`, status: "ACTIVE" },
    });
    assert.equal(accB.status, "ACTIVE", "Existing ACTIVE account status must be preserved");

    const gymA = await prisma.gym.create({
      data: {
        accountId: accA.id,
        name: "Gym A",
        slug: `gym-a-${randomUUID().slice(0, 8)}`,
      },
    });
    const gymB = await prisma.gym.create({
      data: {
        accountId: accB.id,
        name: "Gym B",
        slug: `gym-b-${randomUUID().slice(0, 8)}`,
      },
    });

    const ownerA = await prisma.user.create({
      data: {
        accountId: accA.id,
        contactNumber: `999${Math.floor(1000000 + Math.random() * 8999999)}`,
        name: "Owner A",
        role: "ADMIN",
        isSuperAdmin: false,
      },
    });
    const superAdmin = await prisma.user.create({
      data: {
        contactNumber: `888${Math.floor(1000000 + Math.random() * 8999999)}`,
        name: "Super Admin",
        role: "ADMIN",
        isSuperAdmin: true,
      },
    });

    // -------------------------------------------------------------------------
    // STEP 3: Payment Security Constraints & Atomic Verification
    // -------------------------------------------------------------------------
    const starterPlan = await prisma.saasPlan.findUniqueOrThrow({
      where: { slug: "starter-monthly" },
    });
    const utr = `UTR${Date.now()}${Math.floor(Math.random() * 1000)}`;

    const pendingPay = await prisma.saasUpiPayment.create({
      data: {
        accountId: accA.id,
        planId: starterPlan.id,
        submittedByUserId: ownerA.id,
        amountInr: starterPlan.priceInr,
        upiVpa: "gymos@upi",
        utrNumber: utr,
        screenshotStorageKey: `saas-upi/${accA.id}/proof.png`,
        status: "PENDING",
      },
    });
    assert.equal(pendingPay.status, "PENDING", "Screenshot upload leaves payment PENDING");

    // Duplicate UTR must fail
    await expectDbFailure(
      () =>
        prisma.saasUpiPayment.create({
          data: {
            accountId: accB.id,
            planId: starterPlan.id,
            amountInr: starterPlan.priceInr,
            upiVpa: "gymos@upi",
            utrNumber: utr,
            status: "PENDING",
          },
        }),
      "duplicate utrNumber",
    );

    // Screenshot / VERIFIED without verifiedByUserId + verifiedAt must fail CHECK constraint
    await expectDbFailure(
      () =>
        prisma.$executeRaw`
          UPDATE "SaasUpiPayment"
          SET "status" = 'VERIFIED'
          WHERE "id" = ${pendingPay.id}
        `,
      "VERIFIED without verifier metadata",
    );

    // REJECTED without rejectionReason + verifier metadata must fail CHECK constraint
    await expectDbFailure(
      () =>
        prisma.$executeRaw`
          UPDATE "SaasUpiPayment"
          SET "status" = 'REJECTED',
              "verifiedAt" = NOW(),
              "verifiedByUserId" = ${superAdmin.id},
              "rejectionReason" = '   '
          WHERE "id" = ${pendingPay.id}
        `,
      "REJECTED without non-empty rejectionReason",
    );

    // Unauthorized non-super-admin (gym owner) must be rejected by service authorization
    await assert.rejects(
      () =>
        verifySaasUpiPaymentByActor({
          prisma,
          actorUserId: ownerA.id,
          paymentId: pendingPay.id,
          decision: "VERIFIED",
        }),
      SaasBillingAuthError,
      "Gym owner must be rejected with SaasBillingAuthError",
    );

    // Confirm payment is still PENDING and Account A has no subscription yet
    const stillPending = await prisma.saasUpiPayment.findUniqueOrThrow({
      where: { id: pendingPay.id },
    });
    assert.equal(stillPending.status, "PENDING");

    // Concurrent verification race via real service: only 1 succeeds atomically
    const verifyResults = await Promise.allSettled([
      verifySaasUpiPaymentByActor({
        prisma,
        actorUserId: superAdmin.id,
        paymentId: pendingPay.id,
        decision: "VERIFIED",
      }),
      verifySaasUpiPaymentByActor({
        prisma,
        actorUserId: superAdmin.id,
        paymentId: pendingPay.id,
        decision: "VERIFIED",
      }),
    ]);

    const verifiedWins = verifyResults.filter((r) => r.status === "fulfilled");
    const verifiedLosses = verifyResults.filter((r) => r.status === "rejected");
    assert.equal(verifiedWins.length, 1, "Concurrent verification must win exactly once");
    assert.equal(verifiedLosses.length, 1, "Concurrent verification loser must fail");
    assert.ok(
      (verifiedLosses[0] as PromiseRejectedResult).reason instanceof SaasBillingConflictError,
    );

    const accAAfterVerify = await prisma.account.findUniqueOrThrow({
      where: { id: accA.id },
    });
    assert.equal(accAAfterVerify.status, "ACTIVE");

    // Rejected payment via real service cannot activate subscription
    const pendingForReject = await prisma.saasUpiPayment.create({
      data: {
        accountId: accB.id,
        planId: starterPlan.id,
        amountInr: starterPlan.priceInr,
        upiVpa: "gymos@upi",
        utrNumber: `${utr}-REJ`,
        status: "PENDING",
      },
    });
    const rejRes = await verifySaasUpiPaymentByActor({
      prisma,
      actorUserId: superAdmin.id,
      paymentId: pendingForReject.id,
      decision: "REJECTED",
      rejectionReason: "Invalid UTR",
    });
    assert.equal(rejRes.status, "REJECTED");
    assert.equal(rejRes.subscriptionId, null);
    await assert.rejects(
      () =>
        verifySaasUpiPaymentByActor({
          prisma,
          actorUserId: superAdmin.id,
          paymentId: pendingForReject.id,
          decision: "VERIFIED",
        }),
      SaasBillingConflictError,
    );
    await expectDbFailure(
      () =>
        prisma.saasSubscription.create({
          data: {
            accountId: accB.id,
            planId: starterPlan.id,
            status: "ACTIVE",
            currentPeriodStart: null,
            currentPeriodEnd: null,
            activatedByPaymentId: pendingForReject.id,
          },
        }),
      "ACTIVE subscription without active dates",
    );

    // -------------------------------------------------------------------------
    // STEP 4: Tenant Integrity & Cross-Gym Composite FKs
    // -------------------------------------------------------------------------
    const memberB = await prisma.member.create({
      data: {
        id: `MEM-${randomUUID().slice(0, 8)}`,
        gymId: gymB.id,
        externalCode: `EXT-${randomUUID().slice(0, 8)}`,
        name: "Member B",
        phone: `777${Math.floor(1000000 + Math.random() * 8999999)}`,
      },
    });
    const planA = await prisma.plan.create({
      data: {
        id: randomUUID(),
        gymId: gymA.id,
        name: "Monthly A",
        durationDays: 30,
        price: 1000,
      },
    });

    // Gym A cannot attach Gym B's member in Membership or Payment
    await expectDbFailure(
      () =>
        prisma.membership.create({
          data: {
            gymId: gymA.id,
            memberId: memberB.id,
            planId: planA.id,
            startDate: new Date(),
            endDate: new Date(Date.now() + 29 * 86_400_000),
            amount: 1000,
          },
        }),
      "Cross-gym Membership(memberId, gymId)",
    );

    await expectDbFailure(
      () =>
        prisma.payment.create({
          data: {
            gymId: gymA.id,
            memberId: memberB.id,
            amount: 1000,
            method: "UPI",
            receivedById: ownerA.id,
            receivedAt: new Date(),
          },
        }),
      "Cross-gym Payment(memberId, gymId)",
    );

    // Cross-account Gym references rejected by composite (gymId, accountId) FK
    await expectDbFailure(
      () =>
        prisma.accountMembership.create({
          data: {
            userId: ownerA.id,
            accountId: accA.id,
            gymId: gymB.id,
            role: "MANAGER",
          },
        }),
      "Cross-account AccountMembership(gymId, accountId)",
    );

    await expectDbFailure(
      () =>
        prisma.supportTicket.create({
          data: {
            accountId: accA.id,
            gymId: gymB.id,
            createdByUserId: ownerA.id,
            subject: "Cross-tenant test",
            message: "Should fail FK",
          },
        }),
      "Cross-account SupportTicket(gymId, accountId)",
    );

    await expectDbFailure(
      () =>
        prisma.fcmDeviceToken.create({
          data: {
            userId: ownerA.id,
            accountId: accA.id,
            gymId: gymB.id,
            token: `fcm-${randomUUID()}`,
          },
        }),
      "Cross-account FcmDeviceToken(gymId, accountId)",
    );

    await expectDbFailure(
      () =>
        prisma.staffNotification.create({
          data: {
            gymId: gymB.id,
            accountId: accA.id,
            userId: ownerA.id,
            title: "Cross-tenant alert",
            body: "Should fail FK",
          },
        }),
      "Cross-account StaffNotification(gymId, accountId)",
    );

    // MATCH SIMPLE bypass prevention: gymId with NULL accountId must be rejected
    await expectDbFailure(
      () =>
        prisma.fcmDeviceToken.create({
          data: {
            userId: ownerA.id,
            accountId: null,
            gymId: gymA.id,
            token: `fcm-null-acc-${randomUUID()}`,
          },
        }),
      "FcmDeviceToken with gymId and NULL accountId",
    );
    await expectDbFailure(
      () =>
        prisma.staffNotification.create({
          data: {
            gymId: gymA.id,
            accountId: null,
            userId: ownerA.id,
            title: "Null account check",
            body: "Should fail CHECK",
          },
        }),
      "StaffNotification with gymId and NULL accountId",
    );
    await expectDbFailure(
      () =>
        prisma.passwordResetToken.create({
          data: {
            userId: ownerA.id,
            accountId: null,
            gymId: gymA.id,
            tokenHash: `hash-${randomUUID()}`,
            expiresAt: new Date(Date.now() + 900_000),
          },
        }),
      "PasswordResetToken with gymId and NULL accountId",
    );

    // -------------------------------------------------------------------------
    // STEP 5: 48-Hour Trial DB Clock & Extension Checks
    // -------------------------------------------------------------------------
    const trialRow = await prisma.$queryRaw<
      Array<{ id: string; diffSeconds: number }>
    >(Prisma.sql`
      INSERT INTO "Account" ("id", "name", "status", "trialStartedAt", "trialExpiresAt", "updatedAt")
      VALUES (
        gen_random_uuid(),
        'Trial 48h DB Test',
        'TRIAL',
        NOW(),
        NOW() + INTERVAL '48 hours',
        NOW()
      )
      RETURNING
        "id"::text,
        EXTRACT(EPOCH FROM ("trialExpiresAt" - "trialStartedAt"))::int AS "diffSeconds"
    `);
    assert.equal(trialRow[0]?.diffSeconds, 48 * 3600, "Initial trial must equal 172800s");

    // Trial shorter than 48h rejected
    await expectDbFailure(
      () =>
        prisma.$executeRaw`
          INSERT INTO "Account" ("id", "name", "status", "trialStartedAt", "trialExpiresAt", "updatedAt")
          VALUES (gen_random_uuid(), 'Short Trial', 'TRIAL', NOW(), NOW() + INTERVAL '47 hours', NOW())
        `,
      "Trial shorter than 48 hours",
    );

    // Partial trial timestamps (one NULL, one non-NULL) rejected
    await expectDbFailure(
      () =>
        prisma.$executeRaw`
          INSERT INTO "Account" ("id", "name", "status", "trialStartedAt", "trialExpiresAt", "updatedAt")
          VALUES (gen_random_uuid(), 'Partial Trial', 'TRIAL', NOW(), NULL, NOW())
        `,
      "Partial trial timestamps without trialExpiresAt",
    );

    // Un-audited extension (>48h without trialExtendedById) rejected
    await expectDbFailure(
      () =>
        prisma.$executeRaw`
          UPDATE "Account"
          SET "trialExpiresAt" = "trialStartedAt" + INTERVAL '72 hours'
          WHERE "id" = ${trialRow[0]!.id}::uuid
        `,
      "Un-audited trial extension without trialExtendedById",
    );

    // Authorized Super Admin extension + audit log
    await prisma.$transaction([
      prisma.$executeRaw`
        UPDATE "Account"
        SET "trialExpiresAt" = "trialStartedAt" + INTERVAL '72 hours',
            "trialExtendedById" = ${superAdmin.id},
            "trialExtensionNotes" = 'Validated Phase 2 extension'
        WHERE "id" = ${trialRow[0]!.id}::uuid
      `,
      prisma.auditLog.create({
        data: {
          userId: superAdmin.id,
          action: "super_admin_trial_extended",
          entityType: "Account",
          entityId: trialRow[0]!.id,
          details: { extendedHours: 24 },
        },
      }),
    ]);

    // -------------------------------------------------------------------------
    // STEP 6 (Runtime check): Live PostgreSQL RateLimitBucket concurrency & cleanup
    // -------------------------------------------------------------------------
    const rlKeyIp = `198.51.100.${Math.floor(Math.random() * 200 + 10)}`;
    const rlResults = await Promise.all(
      Array.from({ length: 15 }, () =>
        checkPostgresRateLimit(rlKeyIp, "/api/auth/signup", "strict"),
      ),
    );
    assert.equal(
      rlResults.every((r) => r.source === "postgres"),
      true,
      "Rate limiter must use live PostgreSQL source",
    );
    assert.equal(rlResults.filter((r) => r.ok).length, 10);
    assert.equal(rlResults.filter((r) => !r.ok).length, 5);
    const cleanup = await cleanupExpiredRateLimits();
    assert.equal(cleanup.ok, true);

    console.log("PHASE 2 POSTGRESQL VALIDATION PASSED ALL CHECKS.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PHASE 2 POSTGRESQL VALIDATION FAILED:", err);
  process.exit(1);
});
