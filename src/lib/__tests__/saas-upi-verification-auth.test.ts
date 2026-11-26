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
