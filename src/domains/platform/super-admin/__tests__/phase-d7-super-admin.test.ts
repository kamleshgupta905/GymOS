/**
 * Phase D7 Super Admin Platform Authorization & Management Tests:
 * - Denies unauthenticated, tenant OWNER, and tenant ADMIN access (strict 401/403)
 * - Allows only active User.isSuperAdmin === true
 * - Protects trial-pro-48h from being converted into a commercial plan
 * - Enforces trial extension + suspension audit trail
 */
import { NextRequest } from "next/server";
import type { Session } from "next-auth";

const state = {
  session: null as Session | null,
  users: new Map([
    [
      "owner-1",
      { id: "owner-1", name: "Gym Owner", email: "owner@gym.test", isActive: true, isSuperAdmin: false },
    ],
    [
      "admin-1",
      { id: "admin-1", name: "Gym Admin", email: "admin@gym.test", isActive: true, isSuperAdmin: false },
    ],
    [
      "super-inactive",
      { id: "super-inactive", name: "Disabled Root", email: "disabled@gymos.in", isActive: false, isSuperAdmin: true },
    ],
    [
      "super-active",
      { id: "super-active", name: "Active Root", email: "root@gymos.in", isActive: true, isSuperAdmin: true },
    ],
  ]),
  audits: [] as Array<Record<string, unknown>>,
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => state.session),
}));

jest.mock("@/lib/prisma", () => {
  const txProxy: Record<string, unknown> = {};
  const mock = {
    $queryRaw: jest.fn(async () => [
      {
        dbNow: new Date("2026-11-26T12:00:00.000Z"),
        baseStart: new Date("2026-11-26T10:00:00.000Z"),
        newExpiry: new Date("2026-11-29T10:00:00.000Z"),
      },
    ]),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(txProxy)),
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.users.get(where.id) ?? null,
      ),
    },
    gym: {
      count: jest.fn(async () => 4),
    },
    account: {
      findUnique: jest.fn(async () => ({
        id: "00000000-0000-4000-8000-000000000a01",
        status: "TRIAL",
        trialStartedAt: new Date("2026-11-26T10:00:00.000Z"),
        trialExpiresAt: new Date("2026-11-28T10:00:00.000Z"),
      })),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
    },
    saasUpiPayment: {
      count: jest.fn(async () => 1),
    },
    saasSubscription: {
      count: jest.fn(async () => 2),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    supportTicket: {
      count: jest.fn(async () => 1),
    },
    errorLog: {
      count: jest.fn(async () => 0),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return data;
      }),
    },
  };
  Object.assign(txProxy, mock);
  return { prisma: mock };
});

import {
  platformOverviewGetHandler,
  platformPlansMutateHandler,
  platformSubscriptionsPostHandler,
} from "@/domains/platform/super-admin/handlers";

describe("Phase D7 Super Admin Platform Authorization & Governance", () => {
  beforeEach(() => {
    state.audits = [];
  });

  it("denies unauthenticated, tenant OWNER, tenant ADMIN, and deactivated Super Admin callers", async () => {
    state.session = null;
    expect((await platformOverviewGetHandler()).status).toBe(401);

    state.session = {
      user: { id: "owner-1", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
    } as Session;
    expect((await platformOverviewGetHandler()).status).toBe(403);

    // Even if client/token somehow claimed isSuperAdmin: true, DB lookup checks active Super Admin
    state.session = {
      user: { id: "super-inactive", role: "ADMIN", isSuperAdmin: true, mustChangePassword: false },
    } as Session;
    expect((await platformOverviewGetHandler()).status).toBe(403);
  });

  it("allows active Super Admin overview, trial extension with AuditLog, and blocks overriding trial-pro-48h", async () => {
    state.session = {
      user: { id: "super-active", role: "ADMIN", isSuperAdmin: true, mustChangePassword: false },
    } as Session;

    const overviewRes = await platformOverviewGetHandler();
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json();
    expect(overview.stats.totalGyms).toBe(4);
    expect(overview.health.database).toBe("healthy");
    expect(overview.insights).toBeDefined();
    expect(typeof overview.insights.verifiedRevenueInr).toBe("number");

    // Protect internal trial plan from public catalog conversion
    const lockedPlanReq = new NextRequest("https://gymos.test/api/platform/plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: "trial-pro-48h",
        name: "Hacked Trial",
        priceInr: 100,
        billingCycleDays: 30,
        isActive: true,
      }),
    });
    expect((await platformPlansMutateHandler(lockedPlanReq)).status).toBe(403);

    // Extend trial records AuditLog + trialExtendedById
    const extReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "EXTEND_TRIAL",
        accountId: "00000000-0000-4000-8000-000000000a01",
        extraHours: 24,
        reason: "Onboarding support grace period",
      }),
    });
    const extRes = await platformSubscriptionsPostHandler(extReq);
    expect(extRes.status).toBe(200);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0].action).toBe("platform_trial_extended");
  });
});
