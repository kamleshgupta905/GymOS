/**
 * GymOS Audit Remediations Regression & Security Suite:
 * - Member and branch plan capacity limits + concurrent atomic checks
 * - Razorpay create-link D4 entitlement enforcement (expired & suspended rejection)
 * - Super Admin trial extension preserving ACTIVE paid accounts (and using PG NOW)
 * - Fail-closed PG clock enforcement + missing account 403 on mutations
 * - Cron operational scope excluding EXPIRED & SUSPENDED workspaces
 * - Public book-trial GET (read-only allowed) vs POST (blocked on expired trial)
 * - OwnerBillingConsole / createSaasUpiOrder configured & unconfigured schema parity
 */
import type { PrismaClient } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";

const mockState = {
  session: null as Session | null,
  accountStatus: "TRIAL" as "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED",
  trialStartedAt: new Date("2026-11-26T00:00:00.000Z") as Date | null,
  trialExpiresAt: new Date("2026-11-28T00:00:00.000Z") as Date | null,
  dbNow: new Date("2026-11-27T00:00:00.000Z"),
  activePaidSub: false,
  marketplaceEnabled: true,
  gymAccountId: "00000000-0000-4000-8000-000000000a01" as string | null,
  queryRawShouldFail: false,
  leadCounter: 0,
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => mockState.session),
}));

jest.mock("@/lib/marketplace/install", () => ({
  isMarketplaceAppEnabled: jest.fn(async () => mockState.marketplaceEnabled),
}));

jest.mock("@/lib/payments/razorpay", () => ({
  createRazorpayPaymentLink: jest.fn(async () => ({
    id: "rzp_test_link",
    shortUrl: "https://rzp.test/i/1",
    status: "created",
  })),
}));

jest.mock("@/domains/leads/service", () => ({
  createLead: jest.fn(async () => ({ id: `lead-${++mockState.leadCounter}` })),
  convertLeadToTrial: jest.fn(async () => ({ trialVisit: { id: "visit-1" } })),
}));

jest.mock("@/lib/prisma", () => {
  const txProxy: Record<string, unknown> = {};
  const mock = {
    $queryRaw: jest.fn(async (sqlObj: { strings?: readonly string[] }) => {
      if (mockState.queryRawShouldFail) {
        throw new Error("Simulated PG connection failure");
      }
      const joined = (sqlObj?.strings ?? []).join(" ");
      if (joined.includes('FROM "Account"')) {
        return [
          {
            id: mockState.gymAccountId,
            status: mockState.accountStatus,
            isDemo: false,
            trialStartedAt: mockState.trialStartedAt,
            trialExpiresAt: mockState.trialExpiresAt,
            dbNow: mockState.dbNow,
          },
        ];
      }
      return [
        {
          dbNow: mockState.dbNow,
          baseStart: mockState.trialStartedAt ?? mockState.dbNow,
          newExpiry: new Date(
            Math.max(
              (mockState.trialExpiresAt ?? mockState.dbNow).getTime(),
              mockState.dbNow.getTime(),
            ) +
              24 * 3600_000,
          ),
        },
      ];
    }),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      fn(txProxy),
    ),
    account: {
      findUnique: jest.fn(async () => ({
        id: mockState.gymAccountId,
        status: mockState.accountStatus,
        trialStartedAt: mockState.trialStartedAt,
        trialExpiresAt: mockState.trialExpiresAt,
      })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: mockState.gymAccountId,
        ...data,
      })),
    },
    accountMembership: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
    },
    user: {
      findUnique: jest.fn(async () =>
        mockState.gymAccountId ? { accountId: mockState.gymAccountId } : { accountId: null },
      ),
    },
    gym: {
      findFirst: jest.fn(async () => ({
        id: "00000000-0000-4000-8000-00000000aa01",
        name: "Alpha Gym",
        phone: "9999999999",
        address: "MG Road",
        accountId: mockState.gymAccountId,
      })),
      findUnique: jest.fn(async () => ({
        id: "00000000-0000-4000-8000-00000000aa01",
        accountId: mockState.gymAccountId,
      })),
      findMany: jest.fn(async ({ where }: { where?: { Account?: unknown } }) => {
        if (where?.Account) {
          // Simulate Prisma filtering operational gyms (ACTIVE + non-expired TRIAL)
          if (
            mockState.accountStatus === "EXPIRED" ||
            mockState.accountStatus === "SUSPENDED"
          ) {
            return [];
          }
          if (
            mockState.accountStatus === "TRIAL" &&
            mockState.trialExpiresAt &&
            mockState.trialExpiresAt <= mockState.dbNow
          ) {
            return [];
          }
        }
        return [{ id: "00000000-0000-4000-8000-00000000aa01", name: "Alpha Gym" }];
      }),
    },
    saasSubscription: {
      findMany: jest.fn(async () =>
        mockState.activePaidSub
          ? [
              {
                id: "sub-active-1",
                planId: "plan-pro",
                status: "ACTIVE",
                currentPeriodStart: new Date("2026-11-01T00:00:00.000Z"),
                currentPeriodEnd: new Date("2026-12-01T00:00:00.000Z"),
                SaasPlan: { slug: "pro-monthly", name: "Pro", maxMembers: null, maxLocations: 5 },
              },
            ]
          : [],
      ),
      findFirst: jest.fn(async () =>
        mockState.activePaidSub ? { id: "sub-active-1" } : null,
      ),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    paymentCheckoutLink: {
      create: jest.fn(async () => ({ id: "chk-1" })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "chk-1",
        ...data,
      })),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
  };
  Object.assign(txProxy, mock);
  return { prisma: mock };
});

import {
  assertAccountPlanLimitInTx,
  createGymBranchForAccount,
  SaasSubscriptionError,
} from "@/lib/saas/subscriptions";
import { createRazorpayLinkHandler } from "@/domains/payments/handlers/razorpay-link";
import { extendAccountTrialBySuperAdmin } from "@/domains/platform/super-admin/service";
import {
  enforceAccountOperation,
  evaluateAccountEntitlement,
  SaasEntitlementError,
} from "@/lib/saas/entitlements";
import { createApiHandler } from "@/lib/api-handler";
import { getOperationalGymsForCron } from "@/lib/saas/cron-scope";
import {
  GET as bookTrialGet,
  POST as bookTrialPost,
} from "@/app/api/public/book-trial/route";
import { createSaasUpiOrder } from "@/lib/saas/upi-payments";

describe("GymOS Audit Findings Regression & Security Suite", () => {
  beforeEach(() => {
    mockState.accountStatus = "TRIAL";
    mockState.trialStartedAt = new Date("2026-11-26T00:00:00.000Z");
    mockState.trialExpiresAt = new Date("2026-11-28T00:00:00.000Z");
    mockState.dbNow = new Date("2026-11-27T00:00:00.000Z");
    mockState.activePaidSub = false;
    mockState.gymAccountId = "00000000-0000-4000-8000-000000000a01";
    mockState.queryRawShouldFail = false;
    mockState.session = {
      user: {
        id: "owner-1",
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
      expires: "2099-01-01",
    } as Session;
  });

  it("Finding 1: returns aligned unconfigured & configured UPI order contracts without missing order fields", async () => {
    const db = {
      account: { findUnique: jest.fn(async () => ({ id: "acc-1", status: "TRIAL", isDemo: false, trialStartedAt: new Date(), trialExpiresAt: new Date(Date.now() + 86400_000) })) },
      accountMembership: { findUnique: jest.fn(async () => ({ role: "OWNER", isActive: true })) },
      user: { findUnique: jest.fn(async () => ({ isSuperAdmin: false, isActive: true })) },
      saasSubscription: {
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async () => ({ id: "sub-order-1234567890", accountId: "acc-1", planId: "p1", status: "PENDING_VERIFICATION" })),
      },
      saasPlan: {
        findFirst: jest.fn(async () => ({
          id: "p1",
          slug: "pro-monthly",
          name: "Pro",
          priceInr: 3499,
          billingCycleDays: 30,
          maxMembers: null,
          maxLocations: 5,
          isActive: true,
        })),
      },
      saasUpiPayment: { findFirst: jest.fn(async () => null) },
      gym: { count: jest.fn(async () => 1), findFirst: jest.fn(async () => null) },
      member: { count: jest.fn(async () => 10) },
      auditLog: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db)),
    };

    const unconfigured = await createSaasUpiOrder({
      accountId: "acc-1",
      actorUserId: "owner-1",
      planIdentifier: "pro-monthly",
      prismaClient: db as unknown as PrismaClient,
      upiConfigOverride: { configured: false, vpa: null, payeeName: "GymOS", reason: "Not configured" },
    });
    expect(unconfigured).toMatchObject({
      configured: false,
      code: "UPI_NOT_CONFIGURED",
      reason: "Not configured",
    });

    process.env.QR_SECRET = "test-qr-signing-secret-minimum-32-chars!!";
    const configured = await createSaasUpiOrder({
      accountId: "acc-1",
      actorUserId: "owner-1",
      planIdentifier: "pro-monthly",
      prismaClient: db as unknown as PrismaClient,
      upiConfigOverride: { configured: true, vpa: "gymos@testbank", payeeName: "GymOS SaaS" },
    });
    expect(configured).toMatchObject({
      configured: true,
      orderRef: expect.stringContaining("GYMOS"),
      upiVpa: "gymos@testbank",
      payeeName: "GymOS SaaS",
      plan: expect.objectContaining({ name: "Pro", priceInr: 3499 }),
    });
  });

  it("Finding 2: enforces maxMembers under concurrent admission and blocks branches exceeding maxLocations", async () => {
    let memberCount = 149; // 1 slot left under Starter maxMembers=150
    let lockChain = Promise.resolve();
    const accId = "00000000-0000-4000-8000-000000000c01";

    const fakeTx = {
      $executeRaw: jest.fn(async () => {
        // Simulate pg_advisory_xact_lock serializing concurrent calls
      }),
      $queryRaw: jest.fn(async () => [
        {
          id: accId,
          status: "ACTIVE",
          isDemo: false,
          trialStartedAt: null,
          trialExpiresAt: null,
          dbNow: new Date("2026-11-27T00:00:00.000Z"),
        },
      ]),
      saasSubscription: {
        findMany: jest.fn(async () => [
          {
            id: "sub-starter",
            planId: "plan-starter",
            status: "ACTIVE",
            currentPeriodStart: new Date("2026-11-01T00:00:00.000Z"),
            currentPeriodEnd: new Date("2026-12-01T00:00:00.000Z"),
            SaasPlan: { slug: "starter-monthly", name: "Starter", maxMembers: 150, maxLocations: 1 },
          },
        ]),
      },
      gym: {
        count: jest.fn(async () => 1),
        create: jest.fn(async () => ({ id: "gym-2" })),
      },
      member: {
        count: jest.fn(async () => memberCount),
      },
    };

    const runSerializedAdmission = async () => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise((r) => {
        release = r;
      });
      await prev;
      try {
        await assertAccountPlanLimitInTx({
          tx: fakeTx as unknown as PrismaClient,
          accountId: accId,
          target: "members",
        });
        memberCount += 1;
        return "admitted";
      } finally {
        release();
      }
    };

    const race = await Promise.allSettled([
      runSerializedAdmission(),
      runSerializedAdmission(),
    ]);
    const passed = race.filter((r) => r.status === "fulfilled");
    const blocked = race.filter((r) => r.status === "rejected");
    expect(passed).toHaveLength(1);
    expect(blocked).toHaveLength(1);
    expect((blocked[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      SaasSubscriptionError,
    );

    const txWrapper = {
      ...fakeTx,
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(fakeTx)),
    };
    await expect(
      createGymBranchForAccount({
        accountId: accId,
        name: "Second Branch",
        slug: "second-branch",
        prismaClient: txWrapper as unknown as PrismaClient,
      }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_EXCEEDED", statusCode: 409 });
  });

  it("Finding 5: blocks Razorpay create-link on EXPIRED/SUSPENDED accounts while allowing active trial", async () => {
    const mkReq = () =>
      new NextRequest("https://app.gymos.in/api/payments/razorpay/create-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: 1500, description: "Monthly dues" }),
      });

    // Expired trial -> 402
    mockState.accountStatus = "TRIAL";
    mockState.trialExpiresAt = new Date("2026-11-26T20:00:00.000Z");
    const expiredRes = await createRazorpayLinkHandler(mkReq());
    expect(expiredRes.status).toBe(402);

    // Suspended -> 403
    mockState.accountStatus = "SUSPENDED";
    const suspendedRes = await createRazorpayLinkHandler(mkReq());
    expect(suspendedRes.status).toBe(403);

    // Eligible active trial -> 201
    mockState.accountStatus = "TRIAL";
    mockState.trialExpiresAt = new Date("2026-11-28T00:00:00.000Z");
    const okRes = await createRazorpayLinkHandler(mkReq());
    expect(okRes.status).toBe(201);
  });

  it("Finding 6: preserves Account.status=ACTIVE when Super Admin extends trial window on a paid account", async () => {
    mockState.accountStatus = "ACTIVE";
    mockState.activePaidSub = true;

    const updated = await extendAccountTrialBySuperAdmin({
      accountId: "00000000-0000-4000-8000-000000000a01",
      actorUserId: "super-1",
      extraHours: 24,
      reason: "Goodwill check",
    });
    expect(updated.status).toBe("ACTIVE");
  });

  it("Finding 7: fails closed with 503 on strict PG clock failure and 403 when protected mutation lacks workspace account", async () => {
    mockState.queryRawShouldFail = true;

    await expect(
      evaluateAccountEntitlement({
        accountId: "00000000-0000-4000-8000-000000000a01",
        strictPgClock: true,
      }),
    ).rejects.toBeInstanceOf(SaasEntitlementError);

    const blockedClock = await enforceAccountOperation({
      accountId: "00000000-0000-4000-8000-000000000a01",
      category: "GYM_OPERATIONAL_WRITE",
      strictPgClock: true,
    });
    expect(blockedClock?.status).toBe(503);

    mockState.queryRawShouldFail = false;
    mockState.gymAccountId = null;
    const handler = createApiHandler(async () => NextResponse.json({ ok: true }), {
      rateLimit: "moderate",
    });
    const missingAccRes = await handler(
      new NextRequest("https://app.gymos.in/api/members/custom", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(missingAccRes.status).toBe(403);
    const body = await missingAccRes.json();
    expect(body.code).toBe("WORKSPACE_REQUIRED");
  });

  it("Finding 9: excludes EXPIRED and SUSPENDED tenants from operational cron gym scope", async () => {
    mockState.accountStatus = "ACTIVE";
    expect(await getOperationalGymsForCron()).toHaveLength(1);

    mockState.accountStatus = "EXPIRED";
    expect(await getOperationalGymsForCron()).toHaveLength(0);

    mockState.accountStatus = "SUSPENDED";
    expect(await getOperationalGymsForCron()).toHaveLength(0);
  });

  it("Finding 11: keeps public book-trial GET read-only on expired trial while blocking POST", async () => {
    mockState.accountStatus = "EXPIRED";

    const getRes = await bookTrialGet(
      new NextRequest("https://app.gymos.in/api/public/book-trial?slug=alpha-gym"),
    );
    expect(getRes.status).toBe(200);

    const postRes = await bookTrialPost(
      new NextRequest("https://app.gymos.in/api/public/book-trial", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "alpha-gym",
          name: "Visitor",
          phone: "9876543210",
        }),
      }),
    );
    expect(postRes.status).toBe(402);

    // Eligible active trial accepts POST
    mockState.accountStatus = "TRIAL";
    mockState.trialExpiresAt = new Date("2026-11-28T00:00:00.000Z");
    const okPost = await bookTrialPost(
      new NextRequest("https://app.gymos.in/api/public/book-trial", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "alpha-gym",
          name: "Visitor",
          phone: "9876543210",
        }),
      }),
    );
    expect(okPost.status).toBe(201);
  });
});
