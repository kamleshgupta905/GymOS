/**
 * GymOS Phase D1 Live PostgreSQL 16 Integration Validation.
 * Verifies against real PostgreSQL:
 * - Repeated seedGymosCatalog idempotency, single trial-pro-48h row, excluded from active plans
 * - Exact PostgreSQL NOW() / NOW() + INTERVAL '48 hours' (172800s) timestamps on Account & SaasSubscription
 * - No paid ACTIVE subscription created during signup; Account.plan stays FREE
 * - Legacy pre-existing Account preservation
 * - Real mid-transaction rollback when User.email unique constraint fails after Account/Gym/Sub inserts
 * - Explicit duplicate slug rejection & concurrent auto-slug collision safety
 * - OWNER AccountMembership (gymId = null) workspace access and cross-tenant isolation
 * - OAuth compatibility (existing email link vs unprovisioned new OAuth rejection)
 * - Durable single-use Turnstile token digest replay block via RateLimitBucket
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { INTERNAL_TRIAL_PLAN, seedGymosCatalog } from "../prisma/seed-gymos";
import {
  OwnerProvisioningError,
  provisionOwnerAccountWithWorkspace,
} from "../src/lib/auth/provision-owner";
import { resolveOAuthUser } from "../src/lib/auth/oauth-users";
import { verifyTurnstileToken } from "../src/lib/security/turnstile";
import {
  getEffectiveRoleForGym,
  listAccountsForUser,
} from "../src/lib/account-scope";
import {
  listGymsForUser,
  resolveGymIdForUser,
  userCanAccessGym,
} from "../src/lib/gym-scope";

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
    throw new Error(`Refusing to run disposable D1 tests against host '${host}'`);
  }
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);

  try {
    await prisma.$queryRaw`SELECT 1`;

    // 1. Legacy grandfathered account baseline before seed & signups
    const legacyAccount = await prisma.account.create({
      data: {
        name: `Legacy Gym ${suffix}`,
        plan: "FREE",
        status: "ACTIVE",
        trialStartedAt: null,
        trialExpiresAt: null,
      },
    });

    // 2. Seed idempotency, single trial-pro-48h row, excluded from active public catalog
    await seedGymosCatalog(prisma);
    await seedGymosCatalog(prisma);

    const trialCount = await prisma.saasPlan.count({
      where: { slug: INTERNAL_TRIAL_PLAN.slug },
    });
    assert.equal(trialCount, 1, "Repeated seed must create exactly one trial-pro-48h plan");

    const trialPlan = await prisma.saasPlan.findUniqueOrThrow({
      where: { slug: INTERNAL_TRIAL_PLAN.slug },
    });
    assert.equal(Number(trialPlan.priceInr), 0);
    assert.equal(trialPlan.billingCycleDays, 2);
    assert.equal(trialPlan.maxLocations, 5);
    assert.equal(trialPlan.maxMembers, null);
    assert.equal(trialPlan.isActive, false);

    const activeCatalog = await prisma.saasPlan.findMany({
      where: { isActive: true },
      select: { slug: true },
    });
    assert.equal(
      activeCatalog.some((p) => p.slug === INTERNAL_TRIAL_PLAN.slug),
      false,
      "trial-pro-48h must never appear in active commercial catalog",
    );

    // 3. Owner workspace provisioning + exact PostgreSQL 48h clock + no paid ACTIVE subscription
    const ownerEmail = `owner-a-${suffix}@gymos.test`;
    const slugA = `d1-iron-${suffix}`;
    const wsA = await provisionOwnerAccountWithWorkspace({
      email: ownerEmail,
      name: "D1 Owner A",
      password: "Password123!",
      gymName: `D1 Iron Peak ${suffix}`,
      slug: slugA,
    });

    assert.equal(wsA.account.status, "TRIAL");
    assert.equal(wsA.account.plan, "FREE");
    assert.equal(wsA.gym.slug, slugA);
    assert.equal(wsA.gym.publicBookSlug, slugA);
    assert.equal(wsA.subscription.status, "TRIAL");
    assert.equal(wsA.subscription.planId, trialPlan.id);
    assert.equal(wsA.user.role, "ADMIN");
    assert.equal(wsA.user.isSuperAdmin, false);
    assert.equal(wsA.user.mustChangePassword, false);

    const activeSubCount = await prisma.saasSubscription.count({
      where: { accountId: wsA.account.id, status: "ACTIVE" },
    });
    assert.equal(activeSubCount, 0, "Signup must never create a paid ACTIVE subscription");

    const epochDiffRows = await prisma.$queryRaw<Array<{ seconds: number }>>`
      SELECT EXTRACT(EPOCH FROM ("trialExpiresAt" - "trialStartedAt"))::int AS seconds
      FROM "Account"
      WHERE "id" = ${wsA.account.id}::uuid
    `;
    assert.equal(epochDiffRows[0]?.seconds, 172800, "Account trial duration must equal exact 48h (172800s)");

    const subEpochRows = await prisma.$queryRaw<Array<{ seconds: number }>>`
      SELECT EXTRACT(EPOCH FROM ("currentPeriodEnd" - "currentPeriodStart"))::int AS seconds
      FROM "SaasSubscription"
      WHERE "id" = ${wsA.subscription.id}
    `;
    assert.equal(subEpochRows[0]?.seconds, 172800, "SaasSubscription trial duration must equal exact 48h");

    // 4. Mid-transaction PG rollback: duplicate User.email fails AFTER Account/Gym/Sub writes inside $transaction
    const countsBeforeRollback = await Promise.all([
      prisma.account.count(),
      prisma.gym.count(),
      prisma.saasSubscription.count(),
      prisma.user.count(),
    ]);
    await assert.rejects(
      () =>
        provisionOwnerAccountWithWorkspace({
          email: ownerEmail,
          name: "Rollback Email Dup",
          password: "Password123!",
          gymName: `Rollback Should Revert ${suffix}`,
          slug: `d1-revert-${suffix}`,
        }),
      (err: unknown) =>
        err instanceof OwnerProvisioningError && err.code === "EMAIL_TAKEN",
    );
    const countsAfterRollback = await Promise.all([
      prisma.account.count(),
      prisma.gym.count(),
      prisma.saasSubscription.count(),
      prisma.user.count(),
    ]);
    assert.deepEqual(
      countsAfterRollback,
      countsBeforeRollback,
      "Failed user creation mid-transaction must roll back Account, Gym, and SaasSubscription",
    );

    // 5. Explicit duplicate slug conflict must roll back cleanly without orphan Account
    const accountsBeforeDup = await prisma.account.count();
    await assert.rejects(
      () =>
        provisionOwnerAccountWithWorkspace({
          email: `owner-dup-${suffix}@gymos.test`,
          name: "Duplicate Slug",
          password: "Password123!",
          gymName: "Duplicate Slug Gym",
          slug: slugA,
        }),
      (err: unknown) =>
        err instanceof OwnerProvisioningError && err.code === "SLUG_TAKEN",
    );
    assert.equal(await prisma.account.count(), accountsBeforeDup);

    // 6. Concurrent auto-generated slug provisioning produces isolated workspaces & unique slugs
    const [conc1, conc2] = await Promise.all([
      provisionOwnerAccountWithWorkspace({
        email: `conc-1-${suffix}@gymos.test`,
        name: "Concurrent One",
        password: "Password123!",
        gymName: `Concurrent Power ${suffix}`,
      }),
      provisionOwnerAccountWithWorkspace({
        email: `conc-2-${suffix}@gymos.test`,
        name: "Concurrent Two",
        password: "Password123!",
        gymName: `Concurrent Power ${suffix}`,
      }),
    ]);

    assert.notEqual(conc1.account.id, conc2.account.id);
    assert.notEqual(conc1.gym.slug, conc2.gym.slug);
    assert.notEqual(conc1.gym.publicBookSlug, conc2.gym.publicBookSlug);

    // 7. OWNER AccountMembership (gymId = null) resolves own workspace & isolates cross-tenant
    const ownerAccounts = await listAccountsForUser(wsA.user.id);
    assert.equal(ownerAccounts.length, 1);
    assert.equal(ownerAccounts[0]?.id, wsA.account.id);
    assert.equal(ownerAccounts[0]?.role, "OWNER");

    const ownerGyms = await listGymsForUser(wsA.user.id);
    assert.deepEqual(
      ownerGyms.map((g) => g.id),
      [wsA.gym.id],
    );
    assert.equal(await resolveGymIdForUser(wsA.user.id, null), wsA.gym.id);
    assert.equal(await getEffectiveRoleForGym(wsA.user.id, wsA.gym.id), "OWNER");
    assert.equal(await userCanAccessGym(wsA.user.id, wsA.gym.id), true);
    assert.equal(await userCanAccessGym(wsA.user.id, conc2.gym.id), false);

    // 8. Legacy account untouched
    const reloadedLegacy = await prisma.account.findUniqueOrThrow({
      where: { id: legacyAccount.id },
    });
    assert.equal(reloadedLegacy.status, "ACTIVE");
    assert.equal(reloadedLegacy.plan, "FREE");
    assert.equal(reloadedLegacy.trialExpiresAt, null);

    // 9. OAuth compatibility: existing email links safely, new user without gymName fails safely
    const linkedExisting = await resolveOAuthUser({
      provider: "google",
      providerUserId: `pg-oauth-${suffix}`,
      email: ownerEmail,
      name: "D1 Owner A",
    });
    assert.equal(linkedExisting.id, wsA.user.id);

    process.env.ENABLE_PUBLIC_SIGNUP = "true";
    const accCountBeforeOAuth = await prisma.account.count();
    await assert.rejects(
      () =>
        resolveOAuthUser({
          provider: "google",
          providerUserId: `pg-oauth-new-${suffix}`,
          email: `new-oauth-${suffix}@gymos.test`,
          name: "New OAuth User",
        }),
      /OAuth signup requires gym workspace onboarding details/,
    );
    assert.equal(await prisma.account.count(), accCountBeforeOAuth);

    // 10. Turnstile durable replay defense via RateLimitBucket table
    process.env.TURNSTILE_SECRET_KEY = "pg-test-turnstile-secret-do-not-leak";
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.gymos.in",
          action: "signup",
        }),
        { status: 200 },
      );

    const token = `pg-turnstile-token-${suffix}`;
    const firstVerify = await verifyTurnstileToken({
      token,
      expectedHostname: "app.gymos.in",
      expectedAction: "signup",
      fetchImpl: mockFetch,
    });
    assert.equal(firstVerify.ok, true);

    const replayVerify = await verifyTurnstileToken({
      token,
      expectedHostname: "app.gymos.in",
      expectedAction: "signup",
      fetchImpl: mockFetch,
    });
    assert.equal(replayVerify.ok, false);
    assert.equal(replayVerify.code, "REPLAYED_TOKEN");

    console.log("PHASE D1 POSTGRESQL VALIDATION PASSED ALL CHECKS.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PHASE D1 POSTGRESQL VALIDATION FAILED:", err);
  process.exit(1);
});
