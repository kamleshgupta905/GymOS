import type { PrismaClient } from "@prisma/client";
import {
  DEFAULT_SAAS_PLANS,
  INTERNAL_TRIAL_PLAN,
  TRIAL_PASS_48H_PLAN,
  TRIAL_PASS_48H_SLUG,
  PREMIUM_UPGRADE_PLAN_SLUG,
  seed48HourPassPlan,
  seedGymosCatalog,
} from "../../../../prisma/seed-gymos";
import { runSaasLifecycleSync } from "@/lib/saas/lifecycle-cron";
import {
  assertOneTime48HourPassEligible,
  hasUsedOneTime48HourPass,
  SaasSubscriptionError,
} from "@/lib/saas/subscriptions";

jest.mock("@/lib/saas/notifications", () => ({
  emitSaasLifecycleNotification: jest.fn(async () => ({
    createdCount: 1,
    deduplicatedCount: 0,
  })),
}));

import { emitSaasLifecycleNotification } from "@/lib/saas/notifications";

const mockEmitNotification = emitSaasLifecycleNotification as jest.Mock;

describe("48-hour ₹1 trial pass & post-expiry Pro ₹3,499 WhatsApp prompt", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it("retains inactive trial-pass-48h history alongside pro-monthly ₹3,499 without altering internal trial-pro-48h", async () => {
    const upsertedPlans = new Map<string, Record<string, unknown>>();
    const mockPrisma = {
      saasPlan: {
        upsert: jest.fn(
          async ({
            where,
            create,
          }: {
            where: { slug: string };
            create: Record<string, unknown>;
          }) => {
            upsertedPlans.set(where.slug, create);
            return create;
          },
        ),
      },
      rbacRolePermission: {
        upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => create),
      },
    } as unknown as PrismaClient;

    await seedGymosCatalog(mockPrisma);
    await seed48HourPassPlan(mockPrisma);

    const proPlan = DEFAULT_SAAS_PLANS.find((p) => p.slug === PREMIUM_UPGRADE_PLAN_SLUG);

    expect(TRIAL_PASS_48H_PLAN.slug).toBe(TRIAL_PASS_48H_SLUG);
    expect(TRIAL_PASS_48H_PLAN.priceInr).toBe(1);
    expect(TRIAL_PASS_48H_PLAN.billingCycleDays).toBe(2);
    expect(proPlan?.priceInr).toBe(3499);
    expect(INTERNAL_TRIAL_PLAN.priceInr).toBe(0);
    expect(INTERNAL_TRIAL_PLAN.isActive).toBe(false);
    expect(upsertedPlans.get(TRIAL_PASS_48H_SLUG)?.isActive).toBe(false);
    expect(upsertedPlans.get(INTERNAL_TRIAL_PLAN.slug)?.isActive).toBe(false);
  });

  it("expires lapsed ₹1 48-hour pass and sends WhatsApp reminder directing owner to Pro ₹3,499 billing", async () => {
    process.env.YOUPI_BASE_URL = "https://13-54-6-1.sslip.io";
    process.env.YOUPI_ADMIN_TOKEN = "test-admin-token-123";
    process.env.NEXTAUTH_URL = "https://gymos-roan.vercel.app";

    const sentMessages: Array<{ to: string; message: string }> = [];
    global.fetch = jest.fn(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        to: string;
        message: string;
      };
      sentMessages.push(parsed);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as typeof fetch;

    const mockTx = {
      saasSubscription: {
        updateMany: jest.fn(async () => ({ count: 1 })),
        count: jest.fn(async () => 0),
      },
      account: {
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };

    const mockPrisma = {
      $queryRaw: jest.fn(async () => [{ dbNow: new Date("2026-11-30T10:00:00.000Z") }]),
      account: {
        findMany: jest.fn(async () => []),
      },
      saasSubscription: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: "sub_48h_1",
              accountId: "acc_1",
              currentPeriodEnd: new Date("2026-11-30T08:00:00.000Z"),
              Account: { name: "Iron Core Gym" },
              SaasPlan: {
                slug: TRIAL_PASS_48H_SLUG,
                name: "48-Hour Trial Pass",
                billingCycleDays: 2,
              },
            },
          ])
          .mockResolvedValueOnce([]),
      },
      accountMembership: {
        findFirst: jest.fn(async () => ({ User: { contactNumber: "9315515700" } })),
      },
      $transaction: jest.fn(async (cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)),
    } as unknown as PrismaClient;

    const result = await runSaasLifecycleSync(mockPrisma);

    expect(result.subscriptionsExpired).toBe(1);
    expect(mockEmitNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "acc_1",
        actionUrl: "/dashboard/billing?plan=pro-monthly",
      }),
    );
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].to).toBe("919315515700");
    expect(sentMessages[0].message).toContain("3,499");
    expect(sentMessages[0].message).toContain("plan=pro-monthly");
  });

  it("rejects retired ₹1 trial-pass-48h for new and existing customers while keeping paid plans open", async () => {
    const unusedDb = {
      saasSubscription: { findFirst: jest.fn(async () => null) },
      saasPaymentOrder: { findFirst: jest.fn(async () => null) },
      saasUpiPayment: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaClient;

    await expect(
      hasUsedOneTime48HourPass({ accountId: "acc_new", prismaClient: unusedDb }),
    ).resolves.toBe(false);
    await expect(
      assertOneTime48HourPassEligible({
        accountId: "acc_new",
        planSlug: TRIAL_PASS_48H_SLUG,
        prismaClient: unusedDb,
      }),
    ).rejects.toMatchObject({ code: "PLAN_RETIRED" });

    const paidViaOrderDb = {
      saasSubscription: { findFirst: jest.fn(async () => null) },
      saasPaymentOrder: { findFirst: jest.fn(async () => ({ id: "ord_paid_1" })) },
      saasUpiPayment: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaClient;

    await expect(
      hasUsedOneTime48HourPass({ accountId: "acc_used", prismaClient: paidViaOrderDb }),
    ).resolves.toBe(true);
    await expect(
      assertOneTime48HourPassEligible({
        accountId: "acc_used",
        planSlug: TRIAL_PASS_48H_SLUG,
        prismaClient: paidViaOrderDb,
      }),
    ).rejects.toThrow(SaasSubscriptionError);

    // Commercial upgrade plan remains eligible
    await expect(
      assertOneTime48HourPassEligible({
        accountId: "acc_used",
        planSlug: PREMIUM_UPGRADE_PLAN_SLUG,
        prismaClient: paidViaOrderDb,
      }),
    ).resolves.toBeUndefined();
  });
});
