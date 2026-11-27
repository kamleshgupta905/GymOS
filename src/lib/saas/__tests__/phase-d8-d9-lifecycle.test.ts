/**
 * GymOS Phases D8 + D9 Tests:
 * - Public route classification for /, /features, /pricing, /contact, /privacy, /terms
 * - Onboarding checklist & trial banner snapshot computation
 * - Automated D9 lifecycle cron expiration (trial + paid subscription) using DB NOW()
 * - Idempotent notification emission (WELCOME, TRIAL_STARTED, TRIAL_EXPIRING, TRIAL_EXPIRED,
 *   SUBSCRIPTION_EXPIRING, SUBSCRIPTION_EXPIRED) without duplicates on repeated cron runs.
 */
import type { PrismaClient } from "@prisma/client";
import { ApiAuthClass, classifyRoute } from "@/lib/security/api-auth-classes";
import { getWorkspaceTrialAndChecklist } from "@/lib/saas/onboarding";
import { runSaasLifecycleSync } from "@/lib/saas/lifecycle-cron";

function buildD9MockDb(initialNow: Date) {
  let dbNow = new Date(initialNow);

  const accounts = new Map<
    string,
    {
      id: string;
      name: string;
      plan: "FREE" | "BASIC" | "PRO" | "ENTERPRISE";
      status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
      trialStartedAt: Date | null;
      trialExpiresAt: Date | null;
      suspendedAt: Date | null;
      suspensionReason: string | null;
      updatedAt: Date;
    }
  >();

  const gyms = new Map<
    string,
    {
      id: string;
      accountId: string;
      name: string;
      address: string | null;
      phone: string | null;
      email: string | null;
      logoUrl: string | null;
      upiId: string | null;
      gstNumber: string | null;
      createdAt: Date;
    }
  >();

  const memberships = [
    {
      accountId: "acc-1",
      role: "OWNER",
      isActive: true,
      userId: "owner-1",
      User: { email: "owner1@gym.test", isActive: true },
    },
    {
      accountId: "acc-2",
      role: "OWNER",
      isActive: true,
      userId: "owner-2",
      User: { email: "owner2@gym.test", isActive: true },
    },
    {
      accountId: "acc-3",
      role: "OWNER",
      isActive: true,
      userId: "owner-3",
      User: { email: "owner3@gym.test", isActive: true },
    },
  ];

  const subscriptions: Array<{
    id: string;
    accountId: string;
    planId: string;
    status: "TRIAL" | "PENDING_VERIFICATION" | "ACTIVE" | "EXPIRED" | "CANCELLED";
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    createdAt: Date;
    SaasPlan: {
      id: string;
      slug: string;
      name: string;
      maxMembers: number | null;
      maxLocations: number | null;
    };
  }> = [];

  const notifications: Array<{
    gymId: string;
    recipientUserId: string;
    type: string;
    dedupeKey: string | null;
    title: string;
  }> = [];

  const dedupeSet = new Set<string>();

  const txProxy: Record<string, unknown> = {};
  const prisma = {
    $queryRaw: jest.fn(async (sqlObj: { strings?: readonly string[]; values?: unknown[] }) => {
      const joined = (sqlObj?.strings ?? []).join(" ");
      if (joined.includes('FROM "Account"')) {
        const targetAcc = typeof sqlObj?.values?.[0] === "string" ? accounts.get(sqlObj.values[0]) : undefined;
        return targetAcc
          ? [
              {
                id: targetAcc.id,
                status: targetAcc.status,
                isDemo: false,
                trialStartedAt: targetAcc.trialStartedAt,
                trialExpiresAt: targetAcc.trialExpiresAt,
                dbNow,
              },
            ]
          : [];
      }
      return [{ dbNow }];
    }),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(txProxy)),
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        accounts.get(where.id) ?? null,
      ),
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            status: string;
            trialExpiresAt?: { not?: null; lte?: Date; gt?: Date };
          };
        }) => {
          return Array.from(accounts.values()).filter((a) => {
            if (a.status !== where.status) return false;
            if (!a.trialExpiresAt) return false;
            if (where.trialExpiresAt?.lte && a.trialExpiresAt > where.trialExpiresAt.lte)
              return false;
            if (where.trialExpiresAt?.gt && a.trialExpiresAt <= where.trialExpiresAt.gt)
              return false;
            return true;
          });
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: { status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED" };
        }) => {
          const acc = accounts.get(where.id);
          if (!acc || acc.status !== where.status) return { count: 0 };
          acc.status = data.status;
          return { count: 1 };
        },
      ),
    },
    saasSubscription: {
      findFirst: jest.fn(async ({ where }: { where: { accountId: string; status?: { in: string[] } } }) => {
        const statuses = where.status?.in ?? [];
        return (
          subscriptions.find(
            (s) => s.accountId === where.accountId && (statuses.length === 0 || statuses.includes(s.status)),
          ) ?? null
        );
      }),
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            status: string;
            currentPeriodEnd?: { not?: null; lte?: Date; gt?: Date };
          };
        }) =>
          subscriptions.filter((s) => {
            if (s.status !== where.status) return false;
            if (!s.currentPeriodEnd) return false;
            if (where.currentPeriodEnd?.lte && s.currentPeriodEnd > where.currentPeriodEnd.lte)
              return false;
            if (where.currentPeriodEnd?.gt && s.currentPeriodEnd <= where.currentPeriodEnd.gt)
              return false;
            return true;
          }),
      ),
      count: jest.fn(
        async ({ where }: { where: { accountId: string; status: string } }) =>
          subscriptions.filter(
            (s) => s.accountId === where.accountId && s.status === where.status,
          ).length,
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id?: string; accountId?: string; status: string };
          data: { status: "TRIAL" | "PENDING_VERIFICATION" | "ACTIVE" | "EXPIRED" | "CANCELLED" };
        }) => {
          let count = 0;
          for (const s of subscriptions) {
            if (where.id && s.id !== where.id) continue;
            if (where.accountId && s.accountId !== where.accountId) continue;
            if (s.status !== where.status) continue;
            s.status = data.status;
            count += 1;
          }
          return { count };
        },
      ),
    },
    gym: {
      findFirst: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        Array.from(gyms.values()).find((g) => g.accountId === where.accountId) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        Array.from(gyms.values()).filter((g) => g.accountId === where.accountId),
      ),
    },
    accountMembership: {
      findMany: jest.fn(
        async ({ where }: { where: { accountId: string; role: string; isActive: boolean } }) =>
          memberships.filter(
            (m) =>
              m.accountId === where.accountId &&
              m.role === where.role &&
              m.isActive === where.isActive,
          ),
      ),
      count: jest.fn(
        async ({ where }: { where: { accountId: string; role: string; isActive: boolean } }) =>
          memberships.filter(
            (m) =>
              m.accountId === where.accountId &&
              m.role === where.role &&
              m.isActive === where.isActive,
          ).length,
      ),
    },
    staffNotification: {
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            gymId: string;
            recipientUserId: string;
            type: string;
            dedupeKey?: string;
            title: string;
          };
        }) => {
          if (data.dedupeKey) {
            const composite = `${data.recipientUserId}:${data.dedupeKey}`;
            if (dedupeSet.has(composite)) {
              const err = new Error("Unique constraint failed") as Error & { code: string };
              err.code = "P2002";
              throw err;
            }
            dedupeSet.add(composite);
          }
          notifications.push({
            gymId: data.gymId,
            recipientUserId: data.recipientUserId,
            type: data.type,
            dedupeKey: data.dedupeKey ?? null,
            title: data.title,
          });
          return data;
        },
      ),
    },
    plan: { count: jest.fn(async () => 2) },
    trainer: { count: jest.fn(async () => 0) },
    member: { count: jest.fn(async () => 12) },
    payment: { count: jest.fn(async () => 4) },
  };
  Object.assign(txProxy, prisma);

  return {
    prisma: prisma as unknown as PrismaClient,
    accounts,
    gyms,
    subscriptions,
    notifications,
    setDbNow(next: Date) {
      dbNow = new Date(next);
    },
  };
}

describe("GymOS Phase D8 + D9 Public Routes, Onboarding & Lifecycle Cron", () => {
  it("classifies /, /features, /pricing, /contact, /privacy, /terms as PUBLIC routes", () => {
    for (const p of ["/", "/features", "/pricing", "/contact", "/privacy", "/terms", "/signup", "/login"]) {
      expect(classifyRoute(p)).toBe(ApiAuthClass.PUBLIC);
    }
    expect(classifyRoute("/dashboard/billing")).toBe(ApiAuthClass.SESSION);
    expect(classifyRoute("/super-admin")).toBe(ApiAuthClass.SESSION);
  });

  it("computes trial banner entitlement and 7-step onboarding checklist accurately", async () => {
    const db = buildD9MockDb(new Date("2026-11-26T10:00:00.000Z"));
    db.accounts.set("acc-1", {
      id: "acc-1",
      name: "Iron Peak Gym",
      plan: "FREE",
      status: "TRIAL",
      trialStartedAt: new Date("2026-11-26T00:00:00.000Z"),
      trialExpiresAt: new Date("2026-11-28T00:00:00.000Z"),
      suspendedAt: null,
      suspensionReason: null,
      updatedAt: new Date(),
    });
    db.gyms.set("gym-1", {
      id: "gym-1",
      accountId: "acc-1",
      name: "Iron Peak Indiranagar",
      address: "100 Feet Road",
      phone: "9876543210",
      email: null,
      logoUrl: null,
      upiId: "ironpeak@okicici",
      gstNumber: null,
      createdAt: new Date(),
    });
    db.subscriptions.push({
      id: "sub-trial",
      accountId: "acc-1",
      planId: "plan-trial",
      status: "TRIAL",
      currentPeriodStart: new Date("2026-11-26T00:00:00.000Z"),
      currentPeriodEnd: new Date("2026-11-28T00:00:00.000Z"),
      createdAt: new Date(),
      SaasPlan: {
        id: "plan-trial",
        slug: "trial-pro-48h",
        name: "48-Hour Trial",
        maxMembers: null,
        maxLocations: 5,
      },
    });

    const summary = await getWorkspaceTrialAndChecklist("acc-1", db.prisma);
    expect(summary).not.toBeNull();
    expect(summary?.entitlement.state).toBe("ACTIVE_TRIAL");
    expect(summary?.checklist).toHaveLength(7);
    // logoUploaded=false, trainersCount=0 -> 5 of 7 complete
    expect(summary?.completedCount).toBe(5);
    expect(summary?.totalCount).toBe(7);
  });

  it("expires trials and paid subscriptions idempotently using DB NOW() without duplicate notifications", async () => {
    const db = buildD9MockDb(new Date("2026-11-28T12:00:00.000Z"));

    // acc-1: Trial expired 2 hours ago
    db.accounts.set("acc-1", {
      id: "acc-1",
      name: "Expired Trial Gym",
      plan: "FREE",
      status: "TRIAL",
      trialStartedAt: new Date("2026-11-26T10:00:00.000Z"),
      trialExpiresAt: new Date("2026-11-28T10:00:00.000Z"),
      suspendedAt: null,
      suspensionReason: null,
      updatedAt: new Date(),
    });
    db.gyms.set("gym-1", {
      id: "gym-1",
      accountId: "acc-1",
      name: "Expired Trial Gym",
      address: null,
      phone: null,
      email: null,
      logoUrl: null,
      upiId: null,
      gstNumber: null,
      createdAt: new Date(),
    });
    db.subscriptions.push({
      id: "sub-t1",
      accountId: "acc-1",
      planId: "plan-trial",
      status: "TRIAL",
      currentPeriodStart: new Date("2026-11-26T10:00:00.000Z"),
      currentPeriodEnd: new Date("2026-11-28T10:00:00.000Z"),
      createdAt: new Date(),
      SaasPlan: {
        id: "plan-trial",
        slug: "trial-pro-48h",
        name: "Trial",
        maxMembers: null,
        maxLocations: 5,
      },
    });

    // acc-2: Trial expiring in 10 hours
    db.accounts.set("acc-2", {
      id: "acc-2",
      name: "Soon Trial Gym",
      plan: "FREE",
      status: "TRIAL",
      trialStartedAt: new Date("2026-11-26T22:00:00.000Z"),
      trialExpiresAt: new Date("2026-11-28T22:00:00.000Z"),
      suspendedAt: null,
      suspensionReason: null,
      updatedAt: new Date(),
    });
    db.gyms.set("gym-2", {
      id: "gym-2",
      accountId: "acc-2",
      name: "Soon Trial Gym",
      address: null,
      phone: null,
      email: null,
      logoUrl: null,
      upiId: null,
      gstNumber: null,
      createdAt: new Date(),
    });

    // acc-3: Paid subscription expired + another expiring soon edge
    db.accounts.set("acc-3", {
      id: "acc-3",
      name: "Paid Expired Gym",
      plan: "PRO",
      status: "ACTIVE",
      trialStartedAt: null,
      trialExpiresAt: null,
      suspendedAt: null,
      suspensionReason: null,
      updatedAt: new Date(),
    });
    db.gyms.set("gym-3", {
      id: "gym-3",
      accountId: "acc-3",
      name: "Paid Expired Gym",
      address: null,
      phone: null,
      email: null,
      logoUrl: null,
      upiId: null,
      gstNumber: null,
      createdAt: new Date(),
    });
    db.subscriptions.push({
      id: "sub-p3",
      accountId: "acc-3",
      planId: "plan-pro",
      status: "ACTIVE",
      currentPeriodStart: new Date("2026-10-28T10:00:00.000Z"),
      currentPeriodEnd: new Date("2026-11-28T10:00:00.000Z"),
      createdAt: new Date(),
      SaasPlan: {
        id: "plan-pro",
        slug: "pro-monthly",
        name: "Pro",
        maxMembers: null,
        maxLocations: 5,
      },
    });

    const firstRun = await runSaasLifecycleSync(db.prisma);
    expect(firstRun.trialsExpired).toBe(1);
    expect(firstRun.trialExpiringAlerts).toBe(1);
    expect(firstRun.subscriptionsExpired).toBe(1);
    expect(db.accounts.get("acc-1")?.status).toBe("EXPIRED");
    expect(db.accounts.get("acc-3")?.status).toBe("EXPIRED");
    expect(db.notifications.map((n) => n.type).sort()).toEqual([
      "SYSTEM",
      "TRIAL_EXPIRED",
      "TRIAL_EXPIRING",
    ]);

    // Repeat run must be completely idempotent (0 new expirations, 0 duplicate notifications)
    const secondRun = await runSaasLifecycleSync(db.prisma);
    expect(secondRun.trialsExpired).toBe(0);
    expect(secondRun.trialExpiringAlerts).toBe(0);
    expect(secondRun.subscriptionsExpired).toBe(0);
    expect(db.notifications).toHaveLength(3);
  });
});
