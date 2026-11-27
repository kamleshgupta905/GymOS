import type { PrismaClient } from "@prisma/client";
import {
  SaasBillingAuthError,
  SaasBillingConflictError,
  verifySaasUpiPaymentByActor,
} from "../saas/verify-upi-payment";

type MockPayment = {
  id: string;
  accountId: string;
  planId: string;
  utrNumber: string;
  status: "PENDING" | "VERIFIED" | "REJECTED";
  subscriptionId: string | null;
  verifiedAt: Date | null;
  verifiedByUserId: string | null;
  rejectionReason: string | null;
  SaasPlan: { slug: string; billingCycleDays: number };
};

describe("Super Admin SaaS UPI Payment Verification Service", () => {
  const users = new Map<
    string,
    { id: string; isActive: boolean; isSuperAdmin: boolean }
  >();
  const payments = new Map<string, MockPayment>();
  const subscriptions: Array<Record<string, unknown>> = [];
  const accountStatuses = new Map<string, string>();
  const auditLogs: Array<Record<string, unknown>> = [];

  const mockPrisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return users.get(where.id) ?? null;
      }),
    },
    saasUpiPayment: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return payments.get(where.id) ?? null;
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: "PENDING" };
          data: Partial<MockPayment>;
        }) => {
          const row = payments.get(where.id);
          if (!row || row.status !== where.status) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<MockPayment>;
        }) => {
          const row = payments.get(where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      ),
    },
    saasSubscription: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const sub = { id: `sub-${subscriptions.length + 1}`, ...data };
        subscriptions.push(sub);
        return sub;
      }),
    },
    account: {
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
          accountStatuses.set(where.id, data.status);
          return { id: where.id, status: data.status };
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data);
        return data;
      }),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(mockPrisma),
    ),
  } as unknown as PrismaClient;

  beforeEach(() => {
    users.clear();
    payments.clear();
    subscriptions.length = 0;
    accountStatuses.clear();
    auditLogs.length = 0;

    users.set("owner-1", { id: "owner-1", isActive: true, isSuperAdmin: false });
    users.set("inactive-sa", {
      id: "inactive-sa",
      isActive: false,
      isSuperAdmin: true,
    });
    users.set("sa-1", { id: "sa-1", isActive: true, isSuperAdmin: true });

    accountStatuses.set("acc-1", "TRIAL");
    payments.set("pay-1", {
      id: "pay-1",
      accountId: "acc-1",
      planId: "plan-starter",
      utrNumber: "UTR123456789012",
      status: "PENDING",
      subscriptionId: null,
      verifiedAt: null,
      verifiedByUserId: null,
      rejectionReason: null,
      SaasPlan: { slug: "starter-monthly", billingCycleDays: 30 },
    });
  });

  it("blocks gym owners and inactive super admins from verifying payments", async () => {
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: mockPrisma,
        actorUserId: "owner-1",
        paymentId: "pay-1",
        decision: "VERIFIED",
      }),
    ).rejects.toThrow(SaasBillingAuthError);

    await expect(
      verifySaasUpiPaymentByActor({
        prisma: mockPrisma,
        actorUserId: "inactive-sa",
        paymentId: "pay-1",
        decision: "VERIFIED",
      }),
    ).rejects.toThrow(SaasBillingAuthError);

    expect(payments.get("pay-1")?.status).toBe("PENDING");
    expect(subscriptions).toHaveLength(0);
    expect(accountStatuses.get("acc-1")).toBe("TRIAL");
  });

  it("atomically verifies once under concurrent super admin calls and writes AuditLog", async () => {
    const results = await Promise.allSettled([
      verifySaasUpiPaymentByActor({
        prisma: mockPrisma,
        actorUserId: "sa-1",
        paymentId: "pay-1",
        decision: "VERIFIED",
      }),
      verifySaasUpiPaymentByActor({
        prisma: mockPrisma,
        actorUserId: "sa-1",
        paymentId: "pay-1",
        decision: "VERIFIED",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      SaasBillingConflictError,
    );
    expect(payments.get("pay-1")?.status).toBe("VERIFIED");
    expect(subscriptions).toHaveLength(1);
    expect(accountStatuses.get("acc-1")).toBe("ACTIVE");
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].action).toBe("saas_upi_payment_verified");
  });

  it("prevents a rejected payment from subsequently activating a subscription", async () => {
    const rej = await verifySaasUpiPaymentByActor({
      prisma: mockPrisma,
      actorUserId: "sa-1",
      paymentId: "pay-1",
      decision: "REJECTED",
      rejectionReason: "UTR mismatch",
    });
    expect(rej.status).toBe("REJECTED");
    expect(subscriptions).toHaveLength(0);

    await expect(
      verifySaasUpiPaymentByActor({
        prisma: mockPrisma,
        actorUserId: "sa-1",
        paymentId: "pay-1",
        decision: "VERIFIED",
      }),
    ).rejects.toThrow(SaasBillingConflictError);
    expect(subscriptions).toHaveLength(0);
    expect(accountStatuses.get("acc-1")).toBe("TRIAL");
  });
});

import {
  assertAccountPlanLimitInTx,
  createGymBranchForAccount,
  SaasSubscriptionError,
} from "../saas/subscriptions";

describe("Serialized Plan Downgrade Verification & Concurrency", () => {
  function createSerializedCapacityHarness(opts: {
    initialMembers: number;
    initialLocations: number;
    starterMaxMembers?: number;
    starterMaxLocations?: number;
  }) {
    let membersCount = opts.initialMembers;
    let locationsCount = opts.initialLocations;
    let lockChain = Promise.resolve();
    const acquiredLocks: string[] = [];
    const accId = "00000000-0000-4000-8000-000000000d01";
    let activePlanSlug = "pro-monthly";
    let activeMaxMembers: number | null = null;
    let activeMaxLocations: number | null = 5;

    const starterPlan = {
      id: "plan-starter",
      slug: "starter-monthly",
      name: "Starter Monthly",
      billingCycleDays: 30,
      maxMembers: opts.starterMaxMembers ?? 150,
      maxLocations: opts.starterMaxLocations ?? 1,
    };

    const payment = {
      id: "pay-downgrade-1",
      accountId: accId,
      planId: starterPlan.id,
      submittedByUserId: "owner-1",
      utrNumber: "UTRDOWNGRADE0001",
      status: "PENDING" as "PENDING" | "VERIFIED" | "REJECTED",
      subscriptionId: "sub-pending-1",
      SaasPlan: starterPlan,
    };

    const subs: Array<{
      id: string;
      accountId: string;
      planId: string;
      status: "TRIAL" | "ACTIVE" | "PENDING_VERIFICATION" | "CANCELLED";
      currentPeriodStart: Date | null;
      currentPeriodEnd: Date | null;
      activatedByPaymentId: string | null;
    }> = [
      {
        id: "sub-pro-active",
        accountId: accId,
        planId: "plan-pro",
        status: "ACTIVE",
        currentPeriodStart: new Date("2026-11-01T00:00:00Z"),
        currentPeriodEnd: new Date("2026-12-01T00:00:00Z"),
        activatedByPaymentId: "pay-prior",
      },
      {
        id: "sub-pending-1",
        accountId: accId,
        planId: starterPlan.id,
        status: "PENDING_VERIFICATION",
        currentPeriodStart: null,
        currentPeriodEnd: null,
        activatedByPaymentId: null,
      },
    ];

    const txClient = {
      $executeRaw: jest.fn(async (sqlObj: { values?: unknown[]; strings?: readonly string[] }) => {
        const joined = (sqlObj?.strings ?? []).join(" ");
        if (joined.includes("pg_advisory_xact_lock")) {
          acquiredLocks.push(String(sqlObj?.values?.[0] ?? ""));
        }
        return 1;
      }),
      $queryRaw: jest.fn(async (sqlObj: { strings?: readonly string[] }) => {
        const joined = (sqlObj?.strings ?? []).join(" ");
        if (joined.includes('FROM "Account"')) {
          return [
            {
              id: accId,
              status: "ACTIVE",
              isDemo: false,
              trialStartedAt: null,
              trialExpiresAt: null,
              dbNow: new Date("2026-11-26T12:00:00Z"),
            },
          ];
        }
        return [{ dbNow: new Date("2026-11-26T12:00:00Z") }];
      }),
      user: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
          where.id === "sa-1" ? { id: "sa-1", isActive: true, isSuperAdmin: true } : null,
        ),
      },
      gym: {
        count: jest.fn(async () => locationsCount),
        create: jest.fn(async () => {
          locationsCount += 1;
          return { id: `gym-${locationsCount}` };
        }),
      },
      member: {
        count: jest.fn(async () => membersCount),
      },
      saasUpiPayment: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
          where.id === payment.id ? { ...payment, SaasPlan: starterPlan } : null,
        ),
        updateMany: jest.fn(
          async ({ data }: { data: Partial<typeof payment> }) => {
            if (payment.status !== "PENDING") return { count: 0 };
            Object.assign(payment, data);
            return { count: 1 };
          },
        ),
        update: jest.fn(async ({ data }: { data: Partial<typeof payment> }) => {
          Object.assign(payment, data);
          return payment;
        }),
      },
      saasSubscription: {
        findFirst: jest.fn(async () => subs.find((s) => s.status === "ACTIVE") ?? null),
        findMany: jest.fn(async () =>
          subs.map((s) => ({
            ...s,
            SaasPlan: {
              slug: activePlanSlug,
              name: activePlanSlug,
              maxMembers: activeMaxMembers,
              maxLocations: activeMaxLocations,
            },
          })),
        ),
        updateMany: jest.fn(async () => {
          for (const s of subs) {
            if (s.id !== payment.subscriptionId) s.status = "CANCELLED";
          }
          return { count: 1 };
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const idx = subs.findIndex((s) => s.id === where.id);
          Object.assign(subs[idx], data);
          if (data.status === "ACTIVE") {
            activePlanSlug = starterPlan.slug;
            activeMaxMembers = starterPlan.maxMembers;
            activeMaxLocations = starterPlan.maxLocations;
          }
          return subs[idx];
        }),
      },
      account: {
        update: jest.fn(async () => ({ id: accId, status: "ACTIVE" })),
      },
      auditLog: { create: jest.fn(async () => ({})) },
      staffNotification: { create: jest.fn(async () => ({})) },
    };

    const db = {
      ...txClient,
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
        const snapshotStatus = payment.status;
        const prev = lockChain;
        let release!: () => void;
        lockChain = new Promise((r) => {
          release = r;
        });
        await prev;
        try {
          return await fn(txClient);
        } catch (err) {
          payment.status = snapshotStatus; // Mirror DB transaction rollback
          throw err;
        } finally {
          release();
        }
      }),
    } as unknown as PrismaClient;

    return {
      accId,
      db,
      payment,
      acquiredLocks,
      bumpMembers: () => {
        membersCount += 1;
      },
      getMembersCount: () => membersCount,
      getLocationsCount: () => locationsCount,
      getActivePlanSlug: () => activePlanSlug,
    };
  }

  it("rejects downgrade verification when current members/locations exceed target plan cap and succeeds within capacity", async () => {
    const overMembers = createSerializedCapacityHarness({ initialMembers: 151, initialLocations: 1 });
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: overMembers.db,
        actorUserId: "sa-1",
        paymentId: overMembers.payment.id,
        decision: "VERIFIED",
      }),
    ).rejects.toThrow(SaasBillingConflictError);
    expect(overMembers.payment.status).toBe("PENDING");
    expect(overMembers.acquiredLocks).toContain(`saas_limit:${overMembers.accId}:locations`);
    expect(overMembers.acquiredLocks).toContain(`saas_limit:${overMembers.accId}:members`);

    const withinCap = createSerializedCapacityHarness({ initialMembers: 150, initialLocations: 1 });
    const verified = await verifySaasUpiPaymentByActor({
      prisma: withinCap.db,
      actorUserId: "sa-1",
      paymentId: withinCap.payment.id,
      decision: "VERIFIED",
    });
    expect(verified.status).toBe("VERIFIED");
    expect(withinCap.getActivePlanSlug()).toBe("starter-monthly");
  });

  it("serializes concurrent member admission with downgrade verification so combined state stays consistent", async () => {
    const h = createSerializedCapacityHarness({ initialMembers: 150, initialLocations: 1 });

    // Concurrent admission adds #151 under advisory lock, then downgrade to maxMembers=150 must fail
    const admit = h.db.$transaction(async (tx) => {
      await assertAccountPlanLimitInTx({ tx, accountId: h.accId, target: "members" });
      h.bumpMembers();
      return "ADMITTED";
    });
    const verify = verifySaasUpiPaymentByActor({
      prisma: h.db,
      actorUserId: "sa-1",
      paymentId: h.payment.id,
      decision: "VERIFIED",
    });

    const [admitRes, verifyRes] = await Promise.allSettled([admit, verify]);
    expect(admitRes.status).toBe("fulfilled");
    expect(verifyRes.status).toBe("rejected");
    expect((verifyRes as PromiseRejectedResult).reason).toBeInstanceOf(SaasBillingConflictError);
    expect(h.payment.status).toBe("PENDING");
    expect(h.getMembersCount()).toBe(151);
  });

  it("serializes concurrent branch creation with downgrade verification so maxLocations cannot be exceeded", async () => {
    const h = createSerializedCapacityHarness({ initialMembers: 10, initialLocations: 1 });

    // Branch creation enters $transaction first -> creates branch #2 -> concurrent downgrade verification sees 2 > 1 and rejects
    const verify = verifySaasUpiPaymentByActor({
      prisma: h.db,
      actorUserId: "sa-1",
      paymentId: h.payment.id,
      decision: "VERIFIED",
    });
    const addBranch = createGymBranchForAccount({
      accountId: h.accId,
      name: "Branch 2",
      slug: "branch-2",
      prismaClient: h.db,
    });

    const [verifyRes, branchRes] = await Promise.allSettled([verify, addBranch]);
    expect(branchRes.status).toBe("fulfilled");
    expect(verifyRes.status).toBe("rejected");
    expect((verifyRes as PromiseRejectedResult).reason).toBeInstanceOf(SaasBillingConflictError);
    expect(h.getLocationsCount()).toBe(2);
    expect(h.getActivePlanSlug()).toBe("pro-monthly");

    // Conversely, once downgrade verification succeeds at 1 location, subsequent/concurrent branch creation #2 is rejected
    const h2 = createSerializedCapacityHarness({ initialMembers: 10, initialLocations: 1 });
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: h2.db,
        actorUserId: "sa-1",
        paymentId: h2.payment.id,
        decision: "VERIFIED",
      }),
    ).resolves.toMatchObject({ status: "VERIFIED" });
    await expect(
      createGymBranchForAccount({
        accountId: h2.accId,
        name: "Branch 2",
        slug: "branch-2",
        prismaClient: h2.db,
      }),
    ).rejects.toBeInstanceOf(SaasSubscriptionError);
    expect(h2.getLocationsCount()).toBe(1);
    expect(h2.getActivePlanSlug()).toBe("starter-monthly");
  });
});
