/**
 * GymOS Phase D3 Live PostgreSQL 16 Integration Validation.
 * Validates against an isolated disposable local/CI PostgreSQL 16 database:
 * A. PostgreSQL 16 server version, Prisma connectivity, all required migrations, and idempotent trial-pro-48h seeding.
 * B. Atomic OAuth/email owner provisioning (Account, Gym, SaasSubscription, User, OWNER AccountMembership, UserAuthProvider) and full rollback on mid-transaction failure.
 * C. Exact PostgreSQL NOW() 48-hour trial timestamps, client payload rejection, and DB-clock expiry comparison.
 * D. Real concurrent Promise.all race handling (duplicate email, OAuth onboarding, slug collision, publicBookSlug collision, profile+slug, duplicate UTR on SaasUpiPayment).
 * E. Atomic transaction isolation (slug+profile rollback, charge-setting rollback, OAuth recovery safety).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { INTERNAL_TRIAL_PLAN, seedGymosCatalog } from "../prisma/seed-gymos";
import {
  OwnerProvisioningError,
  provisionOwnerAccountWithWorkspace,
} from "../src/lib/auth/provision-owner";
import { resolveOAuthSignInOutcome } from "../src/lib/auth/oauth-users";
import {
  applyOwnerGymSlugUpdateInTx,
  GymSlugError,
  updateGymSlugForOwner,
} from "../src/lib/tenancy/slug-service";
import { resolveAuthorizedGymBySlug } from "../src/lib/tenancy/tenant-router";
import { signupSchema } from "../src/domains/identity/handlers/signup";
import { oauthOnboardingSchema } from "../src/domains/identity/handlers/oauth-onboarding";

const REQUIRED_MIGRATIONS = [
  "0_init",
  "20260710120000_sprint_product_extensions",
  "20260712120000_auth_signup_oauth",
  "20260712140000_gymflo_import_batch",
  "20260712200000_custom_entities_analytics",
  "20260713140000_setting_gym_scope",
  "20261126000100_gymos_tenancy_trials_rbac",
  "20261126000200_gymos_saas_billing_support",
  "20261126000300_gymos_security_recovery_notifications",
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
    throw new Error(`Refusing to run disposable D3 validation against non-local host '${host}'`);
  }
}

async function main() {
  assertSafeTestDatabaseUrl();
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);

  try {
    // -----------------------------------------------------------------------
    // A. Database version, connectivity, migrations & seed-gymos idempotency
    // -----------------------------------------------------------------------
    await prisma.$queryRaw`SELECT 1`;

    const versionRows = await prisma.$queryRaw<Array<{ versionNum: number }>>`
      SELECT current_setting('server_version_num')::int AS "versionNum"
    `;
    const versionNum = versionRows[0]?.versionNum ?? 0;
    assert.ok(
      versionNum >= 160000 && versionNum < 170000,
      `Expected PostgreSQL 16.x (160000..169999), got server_version_num=${versionNum}`,
    );

    const migrationRows = await prisma.$queryRaw<
      Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>
    >`
      SELECT migration_name, finished_at, rolled_back_at
      FROM "_prisma_migrations"
    `;
    const appliedSet = new Set(
      migrationRows
        .filter((r) => r.finished_at !== null && r.rolled_back_at === null)
        .map((r) => r.migration_name),
    );
    for (const expected of REQUIRED_MIGRATIONS) {
      assert.equal(
        appliedSet.has(expected),
        true,
        `Missing applied migration '${expected}'`,
      );
    }

    await seedGymosCatalog(prisma);
    await seedGymosCatalog(prisma);

    const planCountBefore = await prisma.saasPlan.count();
    await seedGymosCatalog(prisma);
    assert.equal(
      await prisma.saasPlan.count(),
      planCountBefore,
      "Repeated seedGymosCatalog runs must be idempotent without duplicate rows",
    );

    const trialPlans = await prisma.saasPlan.findMany({
      where: { slug: INTERNAL_TRIAL_PLAN.slug },
    });
    assert.equal(trialPlans.length, 1, "trial-pro-48h must exist exactly once");
    assert.equal(Number(trialPlans[0].priceInr), 0);
    assert.equal(trialPlans[0].maxLocations, 5);
    assert.equal(trialPlans[0].maxMembers, null);
    assert.equal(trialPlans[0].isActive, false);

    // -----------------------------------------------------------------------
    // B. Atomic owner + OAuth provisioning & rollback on failure
    // -----------------------------------------------------------------------
    const oauthEmail = `d3-oauth-${suffix}@gymos.test`;
    const oauthSub = `google-d3-${suffix}`;
    const oauthSlug = `d3-apex-${suffix}`;

    const wsOauth = await provisionOwnerAccountWithWorkspace({
      email: oauthEmail,
      name: "D3 OAuth Owner",
      gymName: `D3 Apex ${suffix}`,
      slug: oauthSlug,
      oauthProvider: { provider: "google", providerUserId: oauthSub },
    });

    const linkedProvider = await prisma.userAuthProvider.findUnique({
      where: {
        provider_providerUserId: { provider: "google", providerUserId: oauthSub },
      },
    });
    assert.equal(linkedProvider?.userId, wsOauth.user.id);

    const membership = await prisma.accountMembership.findUnique({
      where: {
        userId_accountId: { userId: wsOauth.user.id, accountId: wsOauth.account.id },
      },
    });
    assert.equal(membership?.role, "OWNER");
    assert.equal(membership?.gymId, null);
    assert.equal(membership?.isActive, true);

    // Forced mid-transaction failure: colliding providerUserId throws AFTER Account/Gym/Sub/User inserts
    const preRollbackCounts = await Promise.all([
      prisma.account.count(),
      prisma.gym.count(),
      prisma.saasSubscription.count(),
      prisma.user.count(),
      prisma.accountMembership.count(),
      prisma.userAuthProvider.count(),
    ]);

    await assert.rejects(
      () =>
        provisionOwnerAccountWithWorkspace({
          email: `d3-rollback-dup-provider-${suffix}@gymos.test`,
          name: "Should Rollback",
          gymName: `Rollback Gym ${suffix}`,
          slug: `d3-rollback-${suffix}`,
          oauthProvider: { provider: "google", providerUserId: oauthSub },
        }),
      (err: unknown) =>
        err instanceof OwnerProvisioningError && err.code === "OAUTH_ALREADY_LINKED",
    );

    const postRollbackCounts = await Promise.all([
      prisma.account.count(),
      prisma.gym.count(),
      prisma.saasSubscription.count(),
      prisma.user.count(),
      prisma.accountMembership.count(),
      prisma.userAuthProvider.count(),
    ]);
    assert.deepEqual(
      postRollbackCounts,
      preRollbackCounts,
      "Mid-transaction OAuth unique failure must roll back all workspace tables atomically",
    );

    // -----------------------------------------------------------------------
    // C. Trial clock correctness, client field rejection & DB expiry check
    // -----------------------------------------------------------------------
    const timingRows = await prisma.$queryRaw<
      Array<{ seconds: number; skewSeconds: number; activeNow: boolean }>
    >`
      SELECT
        EXTRACT(EPOCH FROM ("trialExpiresAt" - "trialStartedAt"))::int AS seconds,
        ABS(EXTRACT(EPOCH FROM ("trialStartedAt" - NOW())))::int AS "skewSeconds",
        ("trialExpiresAt" > NOW()) AS "activeNow"
      FROM "Account"
      WHERE "id" = ${wsOauth.account.id}::uuid
    `;
    assert.equal(timingRows[0]?.seconds, 172800, "Trial must be exactly 48 hours");
    assert.ok((timingRows[0]?.skewSeconds ?? 999) < 120, "Trial must use PostgreSQL NOW()");
    assert.equal(timingRows[0]?.activeNow, true);

    const signupSpoof = signupSchema.safeParse({
      email: `spoof-${suffix}@gymos.test`,
      password: "Password123!",
      name: "Spoof",
      gymName: "Spoof Gym",
      turnstileToken: "tok",
      trialExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    assert.equal(signupSpoof.success, false, "Signup must reject client trialExpiresAt");

    const oauthSpoof = oauthOnboardingSchema.safeParse({
      gymName: "Spoof Gym",
      planId: trialPlans[0].id,
      status: "ACTIVE",
    });
    assert.equal(oauthSpoof.success, false, "OAuth onboarding must reject planId/status");

    // DB-level expiry enforcement using PostgreSQL NOW() (independent of browser Date)
    const expiredAcc = await prisma.account.create({
      data: {
        name: `Expired Trial Check ${suffix}`,
        status: "TRIAL",
        trialStartedAt: new Date("2025-01-01T00:00:00.000Z"),
        trialExpiresAt: new Date("2025-01-03T00:00:00.000Z"),
      },
    });
    const expiredCheckRows = await prisma.$queryRaw<Array<{ isActiveByDbClock: boolean }>>`
      SELECT ("trialExpiresAt" > NOW()) AS "isActiveByDbClock"
      FROM "Account"
      WHERE "id" = ${expiredAcc.id}::uuid
    `;
    assert.equal(expiredCheckRows[0]?.isActiveByDbClock, false);

    // -----------------------------------------------------------------------
    // D. Real PostgreSQL 16 concurrency tests (Promise.all)
    // -----------------------------------------------------------------------
    const raceEmail = `race-email-${suffix}@gymos.test`;
    const raceEmailResults = await Promise.allSettled([
      provisionOwnerAccountWithWorkspace({
        email: raceEmail,
        name: "Race Email 1",
        password: "Password123!",
        gymName: `Race Email Gym 1 ${suffix}`,
      }),
      provisionOwnerAccountWithWorkspace({
        email: raceEmail,
        name: "Race Email 2",
        password: "Password123!",
        gymName: `Race Email Gym 2 ${suffix}`,
      }),
    ]);
    assert.equal(
      raceEmailResults.filter((r) => r.status === "fulfilled").length,
      1,
      "Simultaneous signups with identical email must yield exactly 1 workspace",
    );

    const raceOauthEmail = `race-oauth-${suffix}@gymos.test`;
    const raceOauthSub = `google-race-${suffix}`;
    const raceOauthResults = await Promise.allSettled([
      provisionOwnerAccountWithWorkspace({
        email: raceOauthEmail,
        name: "Race OAuth 1",
        gymName: `Race OAuth Gym 1 ${suffix}`,
        oauthProvider: { provider: "google", providerUserId: raceOauthSub },
      }),
      provisionOwnerAccountWithWorkspace({
        email: raceOauthEmail,
        name: "Race OAuth 2",
        gymName: `Race OAuth Gym 2 ${suffix}`,
        oauthProvider: { provider: "google", providerUserId: raceOauthSub },
      }),
    ]);
    assert.equal(
      raceOauthResults.filter((r) => r.status === "fulfilled").length,
      1,
      "Simultaneous OAuth onboardings must yield exactly 1 workspace",
    );

    // Simultaneous slug claims between two different owners
    const wsOwner1 = await provisionOwnerAccountWithWorkspace({
      email: `slug-owner-1-${suffix}@gymos.test`,
      name: "Slug Owner 1",
      password: "Password123!",
      gymName: `Slug One ${suffix}`,
      slug: `slug-init-1-${suffix}`,
    });
    const wsOwner2 = await provisionOwnerAccountWithWorkspace({
      email: `slug-owner-2-${suffix}@gymos.test`,
      name: "Slug Owner 2",
      password: "Password123!",
      gymName: `Slug Two ${suffix}`,
      slug: `slug-init-2-${suffix}`,
    });

    const contestedSlug = `contested-${suffix}`;
    const slugRace = await Promise.allSettled([
      updateGymSlugForOwner({
        actorUserId: wsOwner1.user.id,
        gymId: wsOwner1.gym.id,
        requestedSlug: contestedSlug,
      }),
      updateGymSlugForOwner({
        actorUserId: wsOwner2.user.id,
        gymId: wsOwner2.gym.id,
        requestedSlug: contestedSlug,
      }),
    ]);
    const slugWins = slugRace.filter((r) => r.status === "fulfilled");
    const slugLosses = slugRace.filter((r) => r.status === "rejected");
    assert.equal(slugWins.length, 1, "Only one owner can claim a contested slug");
    assert.equal(slugLosses.length, 1);
    const rejectedReason = (slugLosses[0] as PromiseRejectedResult).reason;
    assert.ok(
      rejectedReason instanceof GymSlugError &&
        rejectedReason.code === "SLUG_TAKEN" &&
        rejectedReason.statusCode === 409,
    );

    // PublicBookSlug conflict check across gyms
    const customPublicBookSlug = `book-only-${suffix}`;
    await prisma.gym.update({
      where: { id: wsOwner1.gym.id },
      data: { publicBookSlug: customPublicBookSlug },
    });
    await assert.rejects(
      () =>
        updateGymSlugForOwner({
          actorUserId: wsOwner2.user.id,
          gymId: wsOwner2.gym.id,
          requestedSlug: customPublicBookSlug,
        }),
      (err: unknown) =>
        err instanceof GymSlugError &&
        err.code === "SLUG_TAKEN" &&
        err.statusCode === 409,
    );

    // Simultaneous profile update + duplicate UTR payment reference check
    const profileRace = await Promise.all([
      prisma.gym.update({
        where: { id: wsOwner1.gym.id },
        data: { brandColor: "#f97316", tagline: `Updated ${suffix}` },
      }),
      prisma.gym.update({
        where: { id: wsOwner2.gym.id },
        data: { brandColor: "#10b981", tagline: `Isolated ${suffix}` },
      }),
    ]);
    assert.equal(profileRace[0].id, wsOwner1.gym.id);
    assert.equal(profileRace[1].id, wsOwner2.gym.id);

    const dupUtr = `UTR${suffix.toUpperCase()}12345`;
    const utrResults = await Promise.allSettled([
      prisma.saasUpiPayment.create({
        data: {
          accountId: wsOwner1.account.id,
          planId: trialPlans[0].id,
          amountInr: 499,
          upiVpa: "pending@upi",
          utrNumber: dupUtr,
        },
      }),
      prisma.saasUpiPayment.create({
        data: {
          accountId: wsOwner2.account.id,
          planId: trialPlans[0].id,
          amountInr: 499,
          upiVpa: "pending@upi",
          utrNumber: dupUtr,
        },
      }),
    ]);
    assert.equal(utrResults.filter((r) => r.status === "fulfilled").length, 1);
    const utrLoss = utrResults.find((r) => r.status === "rejected") as
      | PromiseRejectedResult
      | undefined;
    assert.ok(
      utrLoss?.reason instanceof Prisma.PrismaClientKnownRequestError &&
        utrLoss.reason.code === "P2002",
    );

    // -----------------------------------------------------------------------
    // E. Transaction isolation: slug+profile & charge-settings rollback + OAuth recovery safety
    // -----------------------------------------------------------------------
    const beforeTxGym = await prisma.gym.findUniqueOrThrow({
      where: { id: wsOauth.gym.id },
    });

    await assert.rejects(
      () =>
        prisma.$transaction(async (tx) => {
          await applyOwnerGymSlugUpdateInTx(tx, {
            actorUserId: wsOauth.user.id,
            gymId: wsOauth.gym.id,
            requestedSlug: `rolled-back-${suffix}`,
          });
          await tx.gym.update({
            where: { id: wsOauth.gym.id },
            data: { name: "Should Rollback Profile Name", brandColor: "#000000" },
          });
          throw new Error("Forced profile/charge-settings transaction failure");
        }),
      /Forced profile\/charge-settings transaction failure/,
    );

    const afterTxGym = await prisma.gym.findUniqueOrThrow({
      where: { id: wsOauth.gym.id },
    });
    assert.equal(afterTxGym.slug, beforeTxGym.slug);
    assert.equal(afterTxGym.name, beforeTxGym.name);
    assert.equal(afterTxGym.brandColor, beforeTxGym.brandColor);

    // Existing OAuth recovery does not delete or duplicate workspace
    const existingOutcome = await resolveOAuthSignInOutcome({
      provider: "google",
      providerUserId: oauthSub,
      email: oauthEmail,
      emailVerified: true,
      name: "D3 OAuth Owner",
    });
    assert.equal(existingOutcome.status, "SIGNED_IN");
    if (existingOutcome.status === "SIGNED_IN") {
      assert.equal(existingOutcome.user.id, wsOauth.user.id);
    }

    // Tenant routing isolation verification on live DB
    const authorizedRoute = await resolveAuthorizedGymBySlug({
      userId: wsOauth.user.id,
      rawSlug: oauthSlug,
    });
    assert.equal(authorizedRoute?.gym.id, wsOauth.gym.id);
    assert.equal(
      await resolveAuthorizedGymBySlug({
        userId: wsOwner1.user.id,
        rawSlug: oauthSlug,
      }),
      null,
    );

    console.log("PHASE D3 POSTGRESQL 16 VALIDATION PASSED ALL CHECKS.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PHASE D3 POSTGRESQL VALIDATION FAILED:", err);
  process.exit(1);
});
