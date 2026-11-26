/**
 * GymOS Phase C Live PostgreSQL Security Integration Suite.
 * Runs against disposable local or CI PostgreSQL (same safety rules as validate-phase2-postgres.ts).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient, MemberStatus, PaymentMethod } from "@prisma/client";
import { deleteDuplicatePayment, createPayment } from "../src/lib/services/payment.service";
import {
  hasActiveMembership,
  getCurrentMembership,
  shouldExtendMembership,
  createOrExtendMembership,
} from "../src/lib/services/membership.service";
import { updateMemberStatusIfExpired, getMemberWithCurrentStatus } from "../src/lib/services/status-updater.service";
import { getNextSequentialMemberId, getProtectedMemberStats } from "../src/lib/member-protection";
import { getAccountMemberRole } from "../src/lib/account-scope";
import { listGymsForUser, userCanAccessGym } from "../src/lib/gym-scope";
import {
  checkLoginAllowed,
  recordFailedLogin,
  clearLoginAttempts,
} from "../src/lib/auth-security";
import { SaasBillingAuthError, verifySaasUpiPaymentByActor } from "../src/lib/saas/verify-upi-payment";
import { seedGymosCatalog } from "../prisma/seed-gymos";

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
    throw new Error(`Refusing to run disposable security tests against host '${host}'`);
  }
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);

  try {
    await prisma.$queryRaw`SELECT 1`;
    await seedGymosCatalog(prisma);

    const accA = await prisma.account.create({ data: { name: `Sec Acc A ${suffix}`, status: "ACTIVE" } });
    const accB = await prisma.account.create({ data: { name: `Sec Acc B ${suffix}`, status: "ACTIVE" } });

    const gymA1 = await prisma.gym.create({
      data: { accountId: accA.id, name: "Sec Gym A1", slug: `sec-a1-${suffix}` },
    });
    const gymA2 = await prisma.gym.create({
      data: { accountId: accA.id, name: "Sec Gym A2", slug: `sec-a2-${suffix}` },
    });
    const gymB1 = await prisma.gym.create({
      data: { accountId: accB.id, name: "Sec Gym B1", slug: `sec-b1-${suffix}` },
    });

    const ownerA = await prisma.user.create({
      data: {
        accountId: accA.id,
        contactNumber: `91${Math.floor(10000000 + Math.random() * 89999999)}`,
        name: "Owner A",
        role: "ADMIN",
        isSuperAdmin: false,
        AccountMembership: {
          create: { accountId: accA.id, gymId: null, role: "OWNER", isActive: true },
        },
      },
    });
    const branchStaffA1 = await prisma.user.create({
      data: {
        accountId: accA.id,
        contactNumber: `92${Math.floor(10000000 + Math.random() * 89999999)}`,
        name: "Branch A1 Manager",
        role: "SUB_ADMIN",
        isSuperAdmin: false,
        AccountMembership: {
          create: { accountId: accA.id, gymId: gymA1.id, role: "MANAGER", isActive: true },
        },
      },
    });

    const planB = await prisma.plan.create({
      data: {
        id: `plan-b-${suffix}`,
        gymId: gymB1.id,
        name: "Monthly",
        durationDays: 30,
        price: 1000,
      },
    });

    const memberB = await prisma.member.create({
      data: {
        id: `MEM-SEC-B-${suffix}`,
        gymId: gymB1.id,
        name: "Secret Member B",
        phone: `93${Math.floor(10000000 + Math.random() * 89999999)}`,
        status: MemberStatus.ACTIVE,
        joinDate: new Date("2025-01-01"),
      },
    });

    const paymentB = await createPayment({
      memberId: memberB.id,
      gymId: gymB1.id,
      amount: 1000,
      paymentMethod: PaymentMethod.UPI,
      paymentDate: new Date(),
      userId: ownerA.id,
      planId: planB.id,
    });

    // 1. Cross-tenant deleteDuplicatePayment rejected & row stays intact
    await assert.rejects(
      () => deleteDuplicatePayment(paymentB.payment.id, gymA1.id, ownerA.id, "cross-tenant test"),
      /Payment not found/,
    );
    const persistedPaymentB = await prisma.payment.findUnique({ where: { id: paymentB.payment.id } });
    assert.ok(persistedPaymentB, "Cross-tenant delete must preserve Tenant B payment");

    // 2. Cross-tenant membership operations fail closed
    assert.equal(await hasActiveMembership(memberB.id, gymA1.id), false);
    assert.equal(await getCurrentMembership(memberB.id, gymA1.id), null);
    assert.deepEqual(await shouldExtendMembership(memberB.id, gymA1.id), { shouldExtend: false });
    await assert.rejects(() =>
      createOrExtendMembership({
        memberId: memberB.id,
        gymId: gymA1.id,
        planId: planB.id,
        amount: 1000,
        paymentDate: new Date(),
        userId: ownerA.id,
      }),
    );

    // 3. Status updater & member protection strictly scoped to gym
    assert.equal(await updateMemberStatusIfExpired(memberB.id, gymA1.id), false);
    assert.equal(await getMemberWithCurrentStatus(memberB.id, gymA1.id), null);
    const nextCodeA1 = await getNextSequentialMemberId(gymA1.id);
    assert.equal(nextCodeA1, "MEM-610");
    const statsA1 = await getProtectedMemberStats(gymA1.id);
    assert.equal(statsA1.totalMembers, 0);

    // 4. Account-level (gymId: null) vs branch-scoped AccountMembership
    const ownerGyms = await listGymsForUser(ownerA.id);
    assert.deepEqual(
      ownerGyms.map((g) => g.id).sort(),
      [gymA1.id, gymA2.id].sort(),
    );
    assert.equal(await userCanAccessGym(ownerA.id, gymA2.id), true);
    assert.equal(await userCanAccessGym(ownerA.id, gymB1.id), false);

    const branchGyms = await listGymsForUser(branchStaffA1.id);
    assert.deepEqual(branchGyms.map((g) => g.id), [gymA1.id]);
    assert.equal(await userCanAccessGym(branchStaffA1.id, gymA2.id), false);
    assert.equal(await getAccountMemberRole(branchStaffA1.id, accA.id, gymA2.id), null);

    // 5. Real PostgreSQL RateLimitBucket login lockout
    const loginId = `sec-login-${suffix}@gymos.test`;
    await clearLoginAttempts(loginId);
    for (let i = 0; i < 4; i++) {
      const attempt = await recordFailedLogin(loginId);
      assert.equal(attempt.source, "postgres");
      assert.equal(attempt.locked, false);
    }
    const fifth = await recordFailedLogin(loginId);
    assert.equal(fifth.source, "postgres");
    assert.equal(fifth.locked, true);
    const gate = await checkLoginAllowed(loginId);
    assert.equal(gate.source, "postgres");
    assert.equal(gate.allowed, false);
    await clearLoginAttempts(loginId);
    assert.equal((await checkLoginAllowed(loginId)).allowed, true);

    // 6. Owner cannot verify SaaS UPI payment
    const proPlan = await prisma.saasPlan.findFirstOrThrow({
      where: { isActive: true, priceInr: { gt: 0 } },
    });
    const saasPay = await prisma.saasUpiPayment.create({
      data: {
        accountId: accA.id,
        planId: proPlan.id,
        submittedByUserId: ownerA.id,
        amountInr: proPlan.priceInr,
        upiVpa: "gymos@upi",
        utrNumber: `UTRSEC${suffix}`,
        status: "PENDING",
      },
    });
    await assert.rejects(
      () =>
        verifySaasUpiPaymentByActor({
          prisma,
          actorUserId: ownerA.id,
          paymentId: saasPay.id,
          decision: "VERIFIED",
        }),
      SaasBillingAuthError,
    );

    console.log("PHASE C POSTGRESQL SECURITY INTEGRATION PASSED ALL CHECKS.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PHASE C POSTGRESQL SECURITY INTEGRATION FAILED:", err);
  process.exit(1);
});
