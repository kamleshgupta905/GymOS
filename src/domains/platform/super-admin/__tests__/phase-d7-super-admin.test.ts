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
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = state.users.get(where.id);
        return existing ? { ...existing, ...data } : { id: where.id, ...data };
      }),
    },
    gym: {
      count: jest.fn(async () => 4),
    },
    account: {
      findUnique: jest.fn(async () => ({
        id: "00000000-0000-4000-8000-000000000a01",
        name: "Test Gym Workspace",
        status: "TRIAL",
        trialStartedAt: new Date("2026-11-26T10:00:00.000Z"),
        trialExpiresAt: new Date("2026-11-28T10:00:00.000Z"),
      })),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
    },
    saasPlan: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string } }) => {
        if (where.id === "plan-pro") {
          return { id: "plan-pro", slug: "pro-monthly", name: "Pro Monthly", priceInr: 1999 };
        }
        if (where.id === "plan-trial") {
          return { id: "plan-trial", slug: "trial-pro-48h", name: "Trial 48h", priceInr: 1 };
        }
        return null;
      }),
    },
    saasUpiPayment: {
      count: jest.fn(async () => 1),
    },
    saasSubscription: {
      count: jest.fn(async () => 2),
      findFirst: jest.fn(async () => null),
      updateMany: jest.fn(async () => ({ count: 1 })),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "sub-comp-1",
        ...data,
        SaasPlan: { id: "plan-pro", slug: "pro-monthly", name: "Pro Monthly", priceInr: 1999 },
      })),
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

  it("allows only active Super Admin to grant complimentary free plan access, revoke access, and toggle owner users", async () => {
    state.session = {
      user: { id: "owner-1", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
    } as Session;

    const deniedGrantReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "GRANT_COMPLIMENTARY_PLAN",
        accountId: "00000000-0000-4000-8000-000000000a01",
        planId: "plan-pro",
        durationDays: 90,
        reason: "Partner gym",
      }),
    });
    expect((await platformSubscriptionsPostHandler(deniedGrantReq)).status).toBe(403);

    state.session = {
      user: { id: "super-active", role: "ADMIN", isSuperAdmin: true, mustChangePassword: false },
    } as Session;

    const trialPlanGrantReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "GRANT_COMPLIMENTARY_PLAN",
        accountId: "00000000-0000-4000-8000-000000000a01",
        planId: "plan-trial",
        durationDays: 30,
        reason: "Cannot use internal trial",
      }),
    });
    expect((await platformSubscriptionsPostHandler(trialPlanGrantReq)).status).toBe(403);

    const grantReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "GRANT_COMPLIMENTARY_PLAN",
        accountId: "00000000-0000-4000-8000-000000000a01",
        planId: "plan-pro",
        durationDays: 90,
        reason: "Complimentary partner access without payment",
      }),
    });
    const grantRes = await platformSubscriptionsPostHandler(grantReq);
    expect(grantRes.status).toBe(200);
    const grantJson = await grantRes.json();
    expect(grantJson.account.status).toBe("ACTIVE");
    expect(grantJson.subscription.isComplimentary).toBe(true);
    expect(grantJson.subscription.planName).toBe("Pro Monthly");
    expect(state.audits.some((a) => a.action === "platform_complimentary_access_granted")).toBe(true);

    const revokeReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "REVOKE_ACCESS",
        accountId: "00000000-0000-4000-8000-000000000a01",
        reason: "Trial partnership ended",
      }),
    });
    const revokeRes = await platformSubscriptionsPostHandler(revokeReq);
    expect(revokeRes.status).toBe(200);
    const revokeJson = await revokeRes.json();
    expect(revokeJson.account.status).toBe("EXPIRED");
    expect(state.audits.some((a) => a.action === "platform_access_revoked")).toBe(true);

    const selfDeactivateReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "SET_USER_ACTIVE",
        userId: "super-active",
        isActive: false,
        reason: "Self lock test",
      }),
    });
    expect((await platformSubscriptionsPostHandler(selfDeactivateReq)).status).toBe(403);

    const ownerToggleReq = new NextRequest("https://gymos.test/api/platform/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "SET_USER_ACTIVE",
        userId: "owner-1",
        isActive: false,
        reason: "Owner requested pause",
      }),
    });
    const ownerToggleRes = await platformSubscriptionsPostHandler(ownerToggleReq);
    expect(ownerToggleRes.status).toBe(200);
    const ownerToggleJson = await ownerToggleRes.json();
    expect(ownerToggleJson.user.isActive).toBe(false);
    expect(state.audits.some((a) => a.action === "platform_user_deactivated")).toBe(true);
  });
});
