import type { PrismaClient } from "@prisma/client";
import {
  DEFAULT_SAAS_PLANS,
  INTERNAL_TRIAL_PLAN,
  TRIAL_MAX_LOCATIONS,
  TRIAL_MAX_MEMBERS,
} from "../../../../prisma/seed-gymos";
import { evaluateAccountEntitlement } from "../entitlements";
import {
  assertAccountPlanLimitInTx,
  resolveEffectivePlanLimits,
  SaasSubscriptionError,
  validateAccountPlanLimits,
} from "../subscriptions";

describe("48-hour free trial limits (1 location, 10 members) & yearly catalog", () => {
  it("defines 1-location / 10-member caps on INTERNAL_TRIAL_PLAN and includes 1-year plans in DEFAULT_SAAS_PLANS", () => {
    expect(INTERNAL_TRIAL_PLAN.maxLocations).toBe(1);
    expect(INTERNAL_TRIAL_PLAN.maxMembers).toBe(10);
    expect(TRIAL_MAX_LOCATIONS).toBe(1);
    expect(TRIAL_MAX_MEMBERS).toBe(10);

    const yearly = DEFAULT_SAAS_PLANS.filter((p) => p.billingCycleDays === 365);
    expect(yearly.map((p) => p.slug)).toEqual([
      "starter-yearly",
      "growth-yearly",
      "pro-yearly",
    ]);
  });

  it("caps legacy unmigrated trial-pro-48h rows at 1 location and 10 members", async () => {
    const dbNow = new Date("2026-12-04T10:00:00.000Z");
    const mockPrisma = {
      $queryRaw: jest.fn(async () => [
        {
          id: "acc-1",
          status: "TRIAL",
          isDemo: false,
          trialStartedAt: new Date("2026-12-03T10:00:00.000Z"),
          trialExpiresAt: new Date("2026-12-05T10:00:00.000Z"),
          dbNow,
        },
      ]),
      saasSubscription: {
        findMany: jest.fn(async () => [
          {
            id: "sub-1",
            planId: "plan-trial",
            status: "TRIAL",
            currentPeriodStart: new Date("2026-12-03T10:00:00.000Z"),
            currentPeriodEnd: new Date("2026-12-05T10:00:00.000Z"),
            SaasPlan: {
              slug: "trial-pro-48h",
              name: "Pro Trial (48 Hours)",
              maxMembers: null,
              maxLocations: 5,
            },
          },
        ]),
      },
    } as unknown as PrismaClient;

    const snap = await evaluateAccountEntitlement({
      accountId: "acc-1",
      prismaClient: mockPrisma,
      strictPgClock: true,
    });

    expect(snap?.state).toBe("ACTIVE_TRIAL");
    expect(snap?.activeSubscription?.maxLocations).toBe(1);
    expect(snap?.activeSubscription?.maxMembers).toBe(10);
    expect(resolveEffectivePlanLimits(snap!)).toEqual({
      maxLocations: 1,
      maxMembers: 10,
    });
  });

  it("blocks 2nd gym location and 11th member on an active 48-hour trial", async () => {
    const dbNow = new Date("2026-12-04T10:00:00.000Z");
    const mockPrisma = {
      $queryRaw: jest.fn(async () => [
        {
          id: "acc-1",
          status: "TRIAL",
          isDemo: false,
          trialStartedAt: new Date("2026-12-03T10:00:00.000Z"),
          trialExpiresAt: new Date("2026-12-05T10:00:00.000Z"),
          dbNow,
        },
      ]),
      $executeRaw: jest.fn(async () => 1),
      saasSubscription: {
        findMany: jest.fn(async () => []),
      },
      gym: {
        count: jest.fn(async () => 1),
      },
      member: {
        count: jest.fn(async () => 10),
      },
    } as unknown as PrismaClient;

    const locCheck = await validateAccountPlanLimits({
      accountId: "acc-1",
      target: "locations",
      prismaClient: mockPrisma,
    });
    expect(locCheck).toMatchObject({ allowed: false, current: 1, limit: 1 });
    expect(locCheck.message).toMatch(/48-hour free trial.*1 gym location/i);

    const memCheck = await validateAccountPlanLimits({
      accountId: "acc-1",
      target: "members",
      prismaClient: mockPrisma,
    });
    expect(memCheck).toMatchObject({ allowed: false, current: 10, limit: 10 });
    expect(memCheck.message).toMatch(/48-hour free trial.*10 active members/i);

    await expect(
      assertAccountPlanLimitInTx({
        tx: mockPrisma,
        accountId: "acc-1",
        target: "members",
      }),
    ).rejects.toMatchObject({
      code: "PLAN_LIMIT_EXCEEDED",
      statusCode: 409,
    });

    await expect(
      assertAccountPlanLimitInTx({
        tx: mockPrisma,
        accountId: "acc-1",
        target: "locations",
      }),
    ).rejects.toBeInstanceOf(SaasSubscriptionError);
  });
});
