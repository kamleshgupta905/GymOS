/**
 * Phase D4: Authoritative Trial Lifecycle & Entitlement Enforcement Tests.
 * Covers all 7 operation categories, PG NOW() clock authority, active -> expired transition,
 * pending payment still blocked, verified subscription restoration, concurrent writes,
 * client-supplied expiry spoofing resistance, cross-tenant denial, and suspended accounts.
 */
import { NextRequest } from "next/server";
import type { Session } from "next-auth";

const ACC_A = "00000000-0000-4000-8000-000000000a01";
const ACC_B = "00000000-0000-4000-8000-000000000b01";
const GYM_A = "00000000-0000-4000-8000-00000000aa01";
const GYM_B = "00000000-0000-4000-8000-00000000bb01";

type MockAccount = {
  id: string;
  name: string;
  status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  isDemo: boolean;
  trialStartedAt: Date | null;
  trialExpiresAt: Date | null;
};

type MockSub = {
  id: string;
  accountId: string;
  planId: string;
  status: "TRIAL" | "PENDING_VERIFICATION" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  createdAt: Date;
  SaasPlan: {
    slug: string;
    name: string;
    maxMembers: number | null;
    maxLocations: number | null;
  };
};

const state = {
  dbNow: new Date("2026-11-26T12:00:00.000Z"),
  session: null as Session | null,
  accounts: new Map<string, MockAccount>(),
  gyms: new Map<string, { id: string; accountId: string; name: string }>([
    [GYM_A, { id: GYM_A, accountId: ACC_A, name: "Gym Alpha" }],
    [GYM_B, { id: GYM_B, accountId: ACC_B, name: "Gym Beta" }],
  ]),
  subscriptions: [] as MockSub[],
  memberships: [
    { userId: "owner-a", accountId: ACC_A, gymId: null, role: "OWNER" as const, isActive: true },
    { userId: "owner-b", accountId: ACC_B, gymId: null, role: "OWNER" as const, isActive: true },
  ],
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => state.session),
}));

jest.mock("next/headers", () => ({
  cookies: jest.fn(async () => ({ get: () => undefined })),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: jest.fn(async (sqlObj: { values?: unknown[] }) => {
      const targetId = String(sqlObj?.values?.[0] ?? "");
      const acc = state.accounts.get(targetId);
      if (!acc) return [];
      return [
        {
          id: acc.id,
          status: acc.status,
          isDemo: acc.isDemo,
          trialStartedAt: acc.trialStartedAt,
          trialExpiresAt: acc.trialExpiresAt,
          dbNow: state.dbNow,
        },
      ];
    }),
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.accounts.get(where.id) ?? null,
      ),
    },
    gym: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.gyms.get(where.id) ?? null,
      ),
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.gyms.get(where.id) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where?: { accountId?: string } }) =>
        [...state.gyms.values()].filter((g) => !where?.accountId || g.accountId === where.accountId),
      ),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where?: { userId?: string; accountId?: string } }) =>
        state.memberships
          .filter(
            (m) =>
              (!where?.userId || m.userId === where.userId) &&
              (!where?.accountId || m.accountId === where.accountId),
          )
          .map((m) => ({
            ...m,
            Account: state.accounts.get(m.accountId)!,
          })),
      ),
      findFirst: jest.fn(async ({ where }: { where: { userId: string; accountId: string } }) =>
        state.memberships.find(
          (m) => m.userId === where.userId && m.accountId === where.accountId,
        ) ?? null,
      ),
      findUnique: jest.fn(async ({ where }: { where: { userId_accountId: { userId: string; accountId: string } } }) =>
        state.memberships.find(
          (m) =>
            m.userId === where.userId_accountId.userId &&
            m.accountId === where.userId_accountId.accountId,
        ) ?? null,
      ),
    },
    saasSubscription: {
      findMany: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        state.subscriptions
          .filter((s) => s.accountId === where.accountId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      ),
    },
  },
}));

import {
  assertServerActionEntitlement,
  enforceAccountOperation,
  enforceGymWriteEntitlement,
  evaluateAccountEntitlement,
  SaasEntitlementError,
} from "@/lib/saas/entitlements";
import { classifyApiRouteCategory, evaluateOperationPolicy } from "@/lib/saas/policy";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

describe("Phase D4 Trial Lifecycle & Access Enforcement", () => {
  beforeEach(() => {
    state.dbNow = new Date("2026-11-26T12:00:00.000Z");
    state.accounts.clear();
    state.subscriptions = [];
    state.accounts.set(ACC_A, {
      id: ACC_A,
      name: "Gym Alpha",
      status: "TRIAL",
      isDemo: false,
      trialStartedAt: new Date("2026-11-26T12:00:00.000Z"),
      trialExpiresAt: new Date("2026-11-28T12:00:00.000Z"), // exactly +48h
    });
    state.accounts.set(ACC_B, {
      id: ACC_B,
      name: "Gym Beta",
      status: "TRIAL",
      isDemo: false,
      trialStartedAt: new Date("2026-11-26T12:00:00.000Z"),
      trialExpiresAt: new Date("2026-11-28T12:00:00.000Z"),
    });
    state.subscriptions.push({
      id: "sub-trial-a",
      accountId: ACC_A,
      planId: "plan-trial",
      status: "TRIAL",
      currentPeriodStart: new Date("2026-11-26T12:00:00.000Z"),
      currentPeriodEnd: new Date("2026-11-28T12:00:00.000Z"),
      createdAt: new Date("2026-11-26T12:00:00.000Z"),
      SaasPlan: { slug: "trial-pro-48h", name: "Pro Trial (48 Hours)", maxMembers: null, maxLocations: 5 },
    });
    state.session = {
      user: {
        id: "owner-a",
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
    } as Session;
  });

  it("allows operational writes, reads, and billing during an active 48h trial (PG clock authoritative)", async () => {
    const snap = await evaluateAccountEntitlement({ accountId: ACC_A });
    expect(snap?.state).toBe("ACTIVE_TRIAL");
    expect(snap?.trialRemainingSeconds).toBe(48 * 3600);
    expect(snap?.canMutateWorkspace).toBe(true);

    const req = new NextRequest("https://gymos-staging.vercel.app/api/members", {
      method: "POST",
    });
    const ctx = await requireAuthorizedGymContext(req, { permission: "canEditMembers" });
    expect("gymId" in ctx ? ctx.gymId : null).toBe(GYM_A);
  });

  it("blocks gym operational writes immediately when PG trialExpiresAt is reached during an active session", async () => {
    // Same active session crosses the exact 48-hour PostgreSQL boundary
    state.dbNow = new Date("2026-11-28T12:00:00.000Z");

    const postReq = new NextRequest("https://gymos-staging.vercel.app/api/members", {
      method: "POST",
      headers: { "x-gym-id": GYM_A },
      body: JSON.stringify({
        trialExpiresAt: "2099-01-01T00:00:00.000Z", // spoofed client field ignored
      }),
    });
    const postRes = await requireAuthorizedGymContext(postReq, {
      permission: "canEditMembers",
    });
    expect("status" in postRes ? postRes.status : 200).toBe(402);
    if ("status" in postRes) {
      const payload = await postRes.json();
      expect(payload.code).toBe("TRIAL_EXPIRED");
      expect(payload.billingUrl).toBe("/dashboard/billing");
    }

    // Read-only data stays accessible
    const getReq = new NextRequest("https://gymos-staging.vercel.app/api/members", {
      method: "GET",
    });
    const getCtx = await requireAuthorizedGymContext(getReq, {
      permission: "canViewMembers",
    });
    expect("gymId" in getCtx ? getCtx.gymId : null).toBe(GYM_A);

    // Server Actions enforcing operational writes fail closed with SaasEntitlementError
    await expect(
      assertServerActionEntitlement({ accountId: ACC_A, category: "GYM_OPERATIONAL_WRITE" }),
    ).rejects.toBeInstanceOf(SaasEntitlementError);
  });

  it("keeps authentication, billing, UTR submission, and support open after trial expiry, even with pending payment", async () => {
    state.dbNow = new Date("2026-11-28T13:00:00.000Z");
    state.subscriptions.push({
      id: "sub-pending-a",
      accountId: ACC_A,
      planId: "plan-growth",
      status: "PENDING_VERIFICATION",
      currentPeriodStart: null,
      currentPeriodEnd: null,
      createdAt: new Date("2026-11-28T12:30:00.000Z"),
      SaasPlan: { slug: "growth-monthly", name: "Growth Monthly", maxMembers: 500, maxLocations: 1 },
    });

    expect(await enforceAccountOperation({ accountId: ACC_A, category: "AUTHENTICATION" })).toBeNull();
    expect(await enforceAccountOperation({ accountId: ACC_A, category: "READ_ONLY" })).toBeNull();
    expect(await enforceAccountOperation({ accountId: ACC_A, category: "BILLING" })).toBeNull();
    expect(await enforceAccountOperation({ accountId: ACC_A, category: "PAYMENT_SUBMISSION" })).toBeNull();
    expect(await enforceAccountOperation({ accountId: ACC_A, category: "SUPPORT" })).toBeNull();

    // Operational write STILL denied while payment is pending
    const writeDenied = await enforceAccountOperation({
      accountId: ACC_A,
      category: "GYM_OPERATIONAL_WRITE",
    });
    expect(writeDenied?.status).toBe(402);

    // Concurrent writes all fail cleanly with 402
    const concurrentResults = await Promise.all([
      enforceGymWriteEntitlement({ gymId: GYM_A, method: "POST" }),
      enforceGymWriteEntitlement({ gymId: GYM_A, method: "PUT" }),
      enforceGymWriteEntitlement({ gymId: GYM_A, method: "DELETE" }),
    ]);
    for (const res of concurrentResults) {
      expect(res?.status).toBe(402);
    }
  });

  it("restores operational access once an ACTIVE verified subscription exists, and re-blocks when paid period expires", async () => {
    state.dbNow = new Date("2026-11-28T15:00:00.000Z");
    state.accounts.get(ACC_A)!.status = "ACTIVE";
    state.subscriptions.push({
      id: "sub-paid-a",
      accountId: ACC_A,
      planId: "plan-growth",
      status: "ACTIVE",
      currentPeriodStart: new Date("2026-11-28T14:00:00.000Z"),
      currentPeriodEnd: new Date("2026-12-28T14:00:00.000Z"),
      createdAt: new Date("2026-11-28T14:00:00.000Z"),
      SaasPlan: { slug: "growth-monthly", name: "Growth Monthly", maxMembers: 500, maxLocations: 1 },
    });

    const restoredSnap = await evaluateAccountEntitlement({ accountId: ACC_A });
    expect(restoredSnap?.state).toBe("ACTIVE_SUBSCRIPTION");
    expect(restoredSnap?.canMutateWorkspace).toBe(true);
    expect(await enforceGymWriteEntitlement({ gymId: GYM_A, method: "POST" })).toBeNull();

    // Paid period expires on PG clock (even before cron updates Account.status) -> blocked with SUBSCRIPTION_EXPIRED
    state.dbNow = new Date("2026-12-28T14:00:01.000Z");
    const expiredPaidRes = await enforceGymWriteEntitlement({ gymId: GYM_A, method: "POST" });
    expect(expiredPaidRes?.status).toBe(402);
    const body = await expiredPaidRes!.json();
    expect(body.code).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("enforces SUSPENDED account locks, cross-tenant denial, and Super Admin financial authorization", async () => {
    state.accounts.get(ACC_A)!.status = "SUSPENDED";
    const writeRes = await enforceAccountOperation({
      accountId: ACC_A,
      category: "GYM_OPERATIONAL_WRITE",
    });
    expect(writeRes?.status).toBe(403);
    const billingRes = await enforceAccountOperation({
      accountId: ACC_A,
      category: "BILLING",
    });
    expect(billingRes?.status).toBe(403);
    expect(await enforceAccountOperation({ accountId: ACC_A, category: "SUPPORT" })).toBeNull();

    // Owner A cannot access Gym B even if Gym B has active trial
    const crossTenantReq = new NextRequest(
      `https://gymos-staging.vercel.app/api/members?gymId=${GYM_B}`,
      { method: "POST" },
    );
    const crossRes = await requireAuthorizedGymContext(crossTenantReq, {
      permission: "canEditMembers",
    });
    expect("status" in crossRes ? crossRes.status : 200).toBe(403);

    // Non-Super-Admin denied SUPER_ADMIN_FINANCIAL_ACTION
    expect(
      evaluateOperationPolicy("SUPER_ADMIN_FINANCIAL_ACTION", "ACTIVE_SUBSCRIPTION", {
        isSuperAdmin: false,
      }),
    ).toMatchObject({ allowed: false, statusCode: 403, code: "SUPER_ADMIN_REQUIRED" });

    // Route classifier sanity check
    expect(classifyApiRouteCategory("/api/auth/login", "POST")).toBe("AUTHENTICATION");
    expect(classifyApiRouteCategory("/api/saas/payments/submit", "POST")).toBe("PAYMENT_SUBMISSION");
    expect(classifyApiRouteCategory("/api/saas/plans", "GET")).toBe("BILLING");
    expect(classifyApiRouteCategory("/api/saas/support", "POST")).toBe("SUPPORT");
    expect(classifyApiRouteCategory("/api/platform/payments", "POST")).toBe("SUPER_ADMIN_FINANCIAL_ACTION");
    expect(classifyApiRouteCategory("/api/members", "GET")).toBe("READ_ONLY");
    expect(classifyApiRouteCategory("/api/members", "POST")).toBe("GYM_OPERATIONAL_WRITE");
  });

  it("grants Super Admin unrestricted operational/billing access on expired or suspended non-demo workspaces without loosening non-SuperAdmin gates", async () => {
    state.dbNow = new Date("2026-11-28T13:00:00.000Z"); // past trial expiry

    const saSnap = await evaluateAccountEntitlement({
      accountId: ACC_A,
      isSuperAdmin: true,
    });
    expect(saSnap?.state).toBe("TRIAL_EXPIRED");
    expect(saSnap?.canMutateWorkspace).toBe(true);
    expect(saSnap?.canAccessBilling).toBe(true);

    expect(
      await enforceAccountOperation({
        accountId: ACC_A,
        category: "GYM_OPERATIONAL_WRITE",
        isSuperAdmin: true,
      }),
    ).toBeNull();
    expect(
      await enforceGymWriteEntitlement({
        gymId: GYM_A,
        method: "POST",
        isSuperAdmin: true,
      }),
    ).toBeNull();

    state.accounts.get(ACC_A)!.status = "SUSPENDED";
    expect(
      evaluateOperationPolicy("GYM_OPERATIONAL_WRITE", "SUSPENDED", { isSuperAdmin: true }),
    ).toMatchObject({ allowed: true, statusCode: 200 });
    expect(
      evaluateOperationPolicy("GYM_OPERATIONAL_WRITE", "DEMO_READ_ONLY", { isSuperAdmin: true }),
    ).toMatchObject({ allowed: false, statusCode: 403, code: "DEMO_READ_ONLY" });

    // Authenticated Super Admin member route request passes on expired workspace
    state.accounts.get(ACC_A)!.status = "EXPIRED";
    state.session = {
      user: {
        id: "owner-a",
        role: "ADMIN",
        isSuperAdmin: true,
        mustChangePassword: false,
      },
    } as Session;
    const req = new NextRequest(`https://gymos-staging.vercel.app/api/members?gymId=${GYM_A}`, {
      method: "POST",
    });
    const ctx = await requireAuthorizedGymContext(req, { permission: "canEditMembers" });
    expect("gymId" in ctx ? ctx.gymId : null).toBe(GYM_A);
  });
});
