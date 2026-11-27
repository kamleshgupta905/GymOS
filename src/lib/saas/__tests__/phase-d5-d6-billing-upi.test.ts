/**
 * GymOS Phases D5 + D6 Tests:
 * - Public commercial plan catalog (excludes trial-pro-48h)
 * - Plan selection, renewal/upgrade/downgrade rules, limit enforcement
 * - Safe disabled-VPA behavior when SAAS_UPI_VPA is unset/unapproved
 * - Self-hosted UPI intent & SVG QR generation + HMAC signed order token
 * - UTR uniqueness, invalid UTR rejection, cross-tenant proof rejection
 * - Owner self-approval denial, normal Admin denial, Super Admin atomic approval & rejection,
 *   superseding previous TRIAL/ACTIVE subscription cleanly, idempotent notifications.
 */
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { buildTenantObjectKey } from "@/lib/storage/object-keys";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

const ACC_A = "00000000-0000-4000-8000-000000000a01";
const ACC_B = "00000000-0000-4000-8000-000000000b01";
const GYM_A = "00000000-0000-4000-8000-00000000aa01";

type PlanRec = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  priceInr: number;
  billingCycleDays: number;
  maxMembers: number | null;
  maxLocations: number | null;
  features: string[];
  isActive: boolean;
  sortOrder: number;
};

type SubRec = {
  id: string;
  accountId: string;
  planId: string;
  status: "TRIAL" | "PENDING_VERIFICATION" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  activatedByPaymentId: string | null;
  createdAt: Date;
};

type PayRec = {
  id: string;
  accountId: string;
  planId: string;
  subscriptionId: string | null;
  submittedByUserId: string | null;
  amountInr: number;
  upiVpa: string;
  utrNumber: string;
  payerName: string | null;
  screenshotStorageKey: string | null;
  status: "PENDING" | "VERIFIED" | "REJECTED";
  submittedAt: Date;
  verifiedAt: Date | null;
  verifiedByUserId: string | null;
  rejectionReason: string | null;
  notes: string | null;
};

function createInMemoryBillingPrisma() {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const dbNow = new Date("2026-11-26T12:00:00.000Z");

  const plans = new Map<string, PlanRec>([
    [
      "plan-trial",
      {
        id: "plan-trial",
        slug: "trial-pro-48h",
        name: "Pro Trial (48 Hours)",
        description: "Internal 48h trial",
        priceInr: 0,
        billingCycleDays: 2,
        maxMembers: null,
        maxLocations: 5,
        features: [],
        isActive: false,
        sortOrder: 0,
      },
    ],
    [
      "plan-starter",
      {
        id: "plan-starter",
        slug: "starter-monthly",
        name: "Starter Monthly",
        description: "Single gym up to 150 members",
        priceInr: 999,
        billingCycleDays: 30,
        maxMembers: 150,
        maxLocations: 1,
        features: ["Members"],
        isActive: true,
        sortOrder: 1,
      },
    ],
    [
      "plan-growth",
      {
        id: "plan-growth",
        slug: "growth-monthly",
        name: "Growth Monthly",
        description: "Single gym up to 500 members",
        priceInr: 1999,
        billingCycleDays: 30,
        maxMembers: 500,
        maxLocations: 1,
        features: ["Analytics"],
        isActive: true,
        sortOrder: 2,
      },
    ],
    [
      "plan-pro",
      {
        id: "plan-pro",
        slug: "pro-monthly",
        name: "Pro Multi-Branch",
        description: "Up to 5 branches unlimited members",
        priceInr: 3499,
        billingCycleDays: 30,
        maxMembers: null,
        maxLocations: 5,
        features: ["Multi-Branch"],
        isActive: true,
        sortOrder: 3,
      },
    ],
  ]);

  const accounts = new Map([
    [
      ACC_A,
      {
        id: ACC_A,
        name: "Gym Alpha",
        status: "TRIAL" as "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED",
        isDemo: false,
        trialStartedAt: new Date("2026-11-26T10:00:00.000Z"),
        trialExpiresAt: new Date("2026-11-28T10:00:00.000Z"),
        suspendedAt: null as Date | null,
        suspensionReason: null as string | null,
      },
    ],
    [
      ACC_B,
      {
        id: ACC_B,
        name: "Gym Beta",
        status: "TRIAL" as "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED",
        isDemo: false,
        trialStartedAt: new Date("2026-11-26T10:00:00.000Z"),
        trialExpiresAt: new Date("2026-11-28T10:00:00.000Z"),
        suspendedAt: null as Date | null,
        suspensionReason: null as string | null,
      },
    ],
  ]);

  const users = new Map([
    [
      "owner-a",
      {
        id: "owner-a",
        accountId: ACC_A,
        email: "owner-a@gym.test",
        isActive: true,
        isSuperAdmin: false,
        role: "ADMIN",
      },
    ],
    [
      "owner-b",
      {
        id: "owner-b",
        accountId: ACC_B,
        email: "owner-b@gym.test",
        isActive: true,
        isSuperAdmin: false,
        role: "ADMIN",
      },
    ],
    [
      "admin-a",
      {
        id: "admin-a",
        accountId: ACC_A,
        email: "admin-a@gym.test",
        isActive: true,
        isSuperAdmin: false,
        role: "ADMIN",
      },
    ],
    [
      "super-admin",
      {
        id: "super-admin",
        accountId: null,
        email: "root@gymos.test",
        isActive: true,
        isSuperAdmin: true,
        role: "ADMIN",
      },
    ],
  ]);

  const memberships = [
    { userId: "owner-a", accountId: ACC_A, role: "OWNER", isActive: true },
    { userId: "owner-b", accountId: ACC_B, role: "OWNER", isActive: true },
    { userId: "admin-a", accountId: ACC_A, role: "ADMIN", isActive: true },
  ];

  const gyms = [
    { id: GYM_A, accountId: ACC_A, name: "Alpha Branch 1" },
    { id: "00000000-0000-4000-8000-00000000aa02", accountId: ACC_A, name: "Alpha Branch 2" },
    { id: "00000000-0000-4000-8000-00000000bb01", accountId: ACC_B, name: "Beta Branch 1" },
  ];

  const subscriptions: SubRec[] = [
    {
      id: "sub-trial-a",
      accountId: ACC_A,
      planId: "plan-trial",
      status: "TRIAL",
      currentPeriodStart: new Date("2026-11-26T10:00:00.000Z"),
      currentPeriodEnd: new Date("2026-11-28T10:00:00.000Z"),
      activatedByPaymentId: null,
      createdAt: new Date("2026-11-26T10:00:00.000Z"),
    },
  ];
  const payments: PayRec[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];
  const acquiredLocks: string[] = [];
  let lockChain = Promise.resolve();

  const txProxy: Record<string, unknown> = {};
  const mock = {
    $executeRaw: jest.fn(async (sqlObj: { strings?: readonly string[]; values?: unknown[] }) => {
      const joined = (sqlObj?.strings ?? []).join(" ");
      if (joined.includes("pg_advisory_xact_lock")) {
        acquiredLocks.push(String(sqlObj?.values?.[0] ?? ""));
      }
      return 1;
    }),
    $queryRaw: jest.fn(async (sqlObj: { strings?: readonly string[]; values?: unknown[] }) => {
      const joined = (sqlObj?.strings ?? []).join(" ");
      if (joined.includes('FROM "Account"')) {
        const targetId = String(sqlObj?.values?.[0] ?? "");
        const acc = accounts.get(targetId);
        return acc ? [{ ...acc, dbNow }] : [];
      }
      return [{ dbNow }];
    }),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise((r) => {
        release = r;
      });
      await prev;
      try {
        return await fn(txProxy);
      } finally {
        release();
      }
    }),
    saasPlan: {
      findMany: jest.fn(async () =>
        [...plans.values()]
          .filter((p) => p.isActive && p.slug !== "trial-pro-48h" && p.priceInr > 0)
          .sort((a, b) => a.sortOrder - b.sortOrder),
      ),
      findFirst: jest.fn(async ({ where }: { where: { OR: Array<{ id?: string; slug?: string }> } }) => {
        for (const cond of where.OR) {
          for (const p of plans.values()) {
            if ((cond.id && p.id === cond.id) || (cond.slug && p.slug === cond.slug)) return p;
          }
        }
        return null;
      }),
    },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => accounts.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = accounts.get(where.id)!;
        const next = { ...cur, ...data };
        accounts.set(where.id, next as typeof cur);
        return next;
      }),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null),
      findFirst: jest.fn(async () => null),
    },
    accountMembership: {
      findUnique: jest.fn(
        async ({ where }: { where: { userId_accountId: { userId: string; accountId: string } } }) =>
          memberships.find(
            (m) =>
              m.userId === where.userId_accountId.userId &&
              m.accountId === where.userId_accountId.accountId,
          ) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where: { accountId: string; role?: string } }) =>
        memberships
          .filter((m) => m.accountId === where.accountId && (!where.role || m.role === where.role))
          .map((m) => ({
            ...m,
            User: users.get(m.userId)!,
          })),
      ),
    },
    gym: {
      count: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        gyms.filter((g) => g.accountId === where.accountId).length,
      ),
      findFirst: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        gyms.find((g) => g.accountId === where.accountId) ?? null,
      ),
    },
    member: {
      count: jest.fn(async () => 12),
    },
    saasSubscription: {
      findMany: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        subscriptions
          .filter((s) => s.accountId === where.accountId)
          .map((s) => ({ ...s, SaasPlan: plans.get(s.planId)! })),
      ),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { accountId: string; status?: string | { in: string[] } };
        }) => {
          const hit = subscriptions.find((s) => {
            if (s.accountId !== where.accountId) return false;
            if (typeof where.status === "string") return s.status === where.status;
            if (where.status && "in" in where.status) return where.status.in.includes(s.status);
            return true;
          });
          return hit ? { ...hit, SaasPlan: plans.get(hit.planId)! } : null;
        },
      ),
      create: jest.fn(async ({ data }: { data: Partial<SubRec> }) => {
        const rec: SubRec = {
          id: nextId("sub"),
          accountId: data.accountId!,
          planId: data.planId!,
          status: data.status!,
          currentPeriodStart: data.currentPeriodStart ?? null,
          currentPeriodEnd: data.currentPeriodEnd ?? null,
          activatedByPaymentId: data.activatedByPaymentId ?? null,
          createdAt: new Date(dbNow),
        };
        subscriptions.push(rec);
        return rec;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<SubRec> }) => {
        const idx = subscriptions.findIndex((s) => s.id === where.id);
        subscriptions[idx] = { ...subscriptions[idx], ...data };
        return subscriptions[idx];
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id?: string | { not?: string };
            accountId?: string;
            status?: string | { in: string[] };
          };
          data: Partial<SubRec>;
        }) => {
          let count = 0;
          for (let i = 0; i < subscriptions.length; i++) {
            const s = subscriptions[i];
            if (where.accountId && s.accountId !== where.accountId) continue;
            if (typeof where.id === "string" && s.id !== where.id) continue;
            if (where.id && typeof where.id === "object" && where.id.not && s.id === where.id.not) continue;
            if (typeof where.status === "string" && s.status !== where.status) continue;
            if (where.status && typeof where.status === "object" && !where.status.in.includes(s.status)) {
              continue;
            }
            subscriptions[i] = { ...s, ...data };
            count += 1;
          }
          return { count };
        },
      ),
    },
    saasUpiPayment: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { accountId?: string; status?: string; screenshotStorageKey?: string };
        }) => {
          return (
            payments.find((p) => {
              if (where.accountId && p.accountId !== where.accountId) return false;
              if (where.status && p.status !== where.status) return false;
              if (
                where.screenshotStorageKey &&
                p.screenshotStorageKey !== where.screenshotStorageKey
              ) {
                return false;
              }
              return true;
            }) ?? null
          );
        },
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const p = payments.find((row) => row.id === where.id);
        return p ? { ...p, SaasPlan: plans.get(p.planId)! } : null;
      }),
      create: jest.fn(async ({ data }: { data: Partial<PayRec> }) => {
        if (
          (data.status ?? "PENDING") === "PENDING" &&
          payments.some((p) => p.accountId === data.accountId && p.status === "PENDING")
        ) {
          const { Prisma } = require("@prisma/client");
          throw new Prisma.PrismaClientKnownRequestError("Unique pending payment conflict", {
            code: "P2002",
            clientVersion: "6.19.2",
            meta: { target: ["accountId"] },
          });
        }
        if (payments.some((p) => p.utrNumber === data.utrNumber)) {
          const { Prisma } = require("@prisma/client");
          throw new Prisma.PrismaClientKnownRequestError("Unique UTR conflict", {
            code: "P2002",
            clientVersion: "6.19.2",
            meta: { target: ["utrNumber"] },
          });
        }
        const rec: PayRec = {
          id: data.id ?? nextId("pay"),
          accountId: data.accountId!,
          planId: data.planId!,
          subscriptionId: data.subscriptionId ?? null,
          submittedByUserId: data.submittedByUserId ?? null,
          amountInr: Number(data.amountInr),
          upiVpa: data.upiVpa!,
          utrNumber: data.utrNumber!,
          payerName: data.payerName ?? null,
          screenshotStorageKey: data.screenshotStorageKey ?? null,
          status: (data.status as PayRec["status"]) ?? "PENDING",
          submittedAt: new Date(dbNow),
          verifiedAt: null,
          verifiedByUserId: null,
          rejectionReason: null,
          notes: data.notes ?? null,
        };
        payments.push(rec);
        return rec;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<PayRec> }) => {
        const idx = payments.findIndex((p) => p.id === where.id);
        payments[idx] = { ...payments[idx], ...data };
        return payments[idx];
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: Partial<PayRec>;
        }) => {
          const idx = payments.findIndex((p) => p.id === where.id && p.status === where.status);
          if (idx === -1) return { count: 0 };
          payments[idx] = { ...payments[idx], ...data };
          return { count: 1 };
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        audits.push(data);
        return data;
      }),
    },
    staffNotification: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (notifications.some((n) => n.dedupeKey === data.dedupeKey)) {
          const { Prisma } = require("@prisma/client");
          throw new Prisma.PrismaClientKnownRequestError("Duplicate notification", {
            code: "P2002",
            clientVersion: "6.19.2",
          });
        }
        notifications.push(data);
        return data;
      }),
    },
  };

  Object.assign(txProxy, mock);

  return {
    prisma: mock as unknown as PrismaClient,
    accounts,
    subscriptions,
    payments,
    audits,
    notifications,
    acquiredLocks,
  };
}

import { getPublicCommercialPlans, selectCommercialPlanOrder, SaasSubscriptionError } from "@/lib/saas/subscriptions";
import { getSaasUpiConfig, verifySaasOrderPayload } from "@/lib/saas/upi";
import { createSaasUpiOrder, submitSaasUpiPayment, VERCEL_SAFE_UPI_PROOF_MAX_BYTES } from "@/lib/saas/upi-payments";
import { verifySaasUpiPaymentByActor, SaasBillingAuthError, SaasBillingConflictError } from "@/lib/saas/verify-upi-payment";

describe("Phases D5 + D6 Commercial Subscriptions, Self-Hosted UPI & Verification", () => {
  const prevSecret = process.env.QR_SECRET;

  beforeEach(() => {
    process.env.QR_SECRET = "test-qr-signing-secret-minimum-32-chars!!";
  });

  afterEach(() => {
    process.env.QR_SECRET = prevSecret;
  });

  it("excludes internal trial-pro-48h from commercial plans and prevents downgrades below branch count", async () => {
    const db = createInMemoryBillingPrisma();
    const publicPlans = await getPublicCommercialPlans(db.prisma);

    expect(publicPlans.map((p) => p.slug)).toEqual([
      "starter-monthly",
      "growth-monthly",
      "pro-monthly",
    ]);

    // Account A has 2 gyms -> Starter/Growth maxLocations=1 must be blocked cleanly
    await expect(
      selectCommercialPlanOrder({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "starter-monthly",
        prismaClient: db.prisma,
      }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_EXCEEDED", statusCode: 409 });

    // Non-owner Admin cannot initiate SaaS billing changes
    await expect(
      selectCommercialPlanOrder({
        accountId: ACC_A,
        actorUserId: "admin-a",
        planIdentifier: "pro-monthly",
        prismaClient: db.prisma,
      }),
    ).rejects.toMatchObject({ code: "OWNER_REQUIRED", statusCode: 403 });
  });

  it("handles unconfigured SAAS_UPI_VPA safely without fake QR or payment submission", async () => {
    const db = createInMemoryBillingPrisma();
    expect(getSaasUpiConfig({ vpa: "" }).configured).toBe(false);
    expect(getSaasUpiConfig({ vpa: "placeholder@upi" }).configured).toBe(false);

    const unavailableOrder = await createSaasUpiOrder({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      prismaClient: db.prisma,
      upiConfigOverride: getSaasUpiConfig({ vpa: "" }),
    });
    expect(unavailableOrder.configured).toBe(false);

    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTR1234567890",
        prismaClient: db.prisma,
        upiConfigOverride: getSaasUpiConfig({ vpa: "" }),
      }),
    ).rejects.toMatchObject({ code: "UPI_NOT_CONFIGURED", statusCode: 503 });
  });

  it("generates self-hosted UPI intent/QR, rejects invalid/duplicate UTR & foreign proofs, and activates atomically on Super Admin approval", async () => {
    const db = createInMemoryBillingPrisma();
    const configuredUpi = getSaasUpiConfig({
      vpa: "gymostest@okaxis",
      payeeName: "GymOS SaaS",
    });
    expect(configuredUpi.configured).toBe(true);
    expect(VERCEL_SAFE_UPI_PROOF_MAX_BYTES).toBe(4 * 1024 * 1024);

    const order = await createSaasUpiOrder({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
    });
    expect(order.configured).toBe(true);
    if (!order.configured) throw new Error("expected configured");
    expect(order.upiIntentUri).toContain("upi://pay?");
    expect(order.upiIntentUri).toContain("am=3499.00");
    expect(order.qrSvg).toContain("<svg");
    const verifiedOrder = verifySaasOrderPayload(order.signedOrderToken);
    expect(verifiedOrder.valid).toBe(true);

    // Cross-tenant proof storage key must fail with 403
    const existingKeys = new Set<string>();
    const stubStorage = {
      providerName: "test-stub",
      uploadPrivateObject: jest.fn(),
      createSignedReadUrl: jest.fn(),
      deletePrivateObject: jest.fn(),
      privateObjectExists: jest.fn(async (key: string) => existingKeys.has(key)),
    };

    const crossTenantProofKey = buildTenantObjectKey({
      kind: "saas_upi_proof",
      accountId: ACC_B,
      entityId: "00000000-0000-4000-8000-0000000000b1",
      extension: "png",
    });
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTR202611260001",
        screenshotStorageKey: crossTenantProofKey,
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "INVALID_PROOF_KEY", statusCode: 403 });

    // Nonexistent proof object in private storage must fail with 400 PROOF_NOT_FOUND
    const validProofKey = buildTenantObjectKey({
      kind: "saas_upi_proof",
      accountId: ACC_A,
      entityId: "00000000-0000-4000-8000-0000000000a1",
      extension: "png",
    });
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTR202611260001",
        screenshotStorageKey: validProofKey,
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "PROOF_NOT_FOUND", statusCode: 400 });

    // Once proof object exists in storage, UTR boundary values work identically across 10..32 chars
    existingKeys.add(validProofKey);
    for (const badUtr of ["SHORT9999", "A".repeat(33), "UTR-INVALID-DASH"]) {
      await expect(
        submitSaasUpiPayment({
          accountId: ACC_A,
          actorUserId: "owner-a",
          planIdentifier: "pro-monthly",
          utrNumber: badUtr,
          prismaClient: db.prisma,
          upiConfigOverride: configuredUpi,
          storageAdapter: stubStorage,
        }),
      ).rejects.toMatchObject({ code: "INVALID_UTR", statusCode: 400 });
    }

    // Downgrade submission below current location usage must fail inside submitSaasUpiPayment
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "starter-monthly",
        utrNumber: "UTR10CHARS",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_EXCEEDED", statusCode: 409 });

    // Submit valid UTR + private proof key -> stays PENDING (no active subscription yet!)
    const payment = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "utr202611260001",
      screenshotStorageKey: validProofKey,
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
      storageAdapter: stubStorage,
    });
    expect(payment.status).toBe("PENDING");
    expect(payment.utrNumber).toBe("UTR202611260001");
    expect(Number(payment.amountInr)).toBe(3499);
    expect(db.accounts.get(ACC_A)?.status).toBe("TRIAL");

    // Duplicate pending payment on same workspace blocked with 409 PAYMENT_PENDING_VERIFICATION
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "ANOTHERUTR1234",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_PENDING_VERIFICATION", statusCode: 409 });

    // Duplicate UTR submitted from another account hits unique constraint -> 409 UTR_ALREADY_SUBMITTED
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_B,
        actorUserId: "owner-b",
        planIdentifier: "starter-monthly",
        utrNumber: "UTR202611260001",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "UTR_ALREADY_SUBMITTED", statusCode: 409 });

    // Owner or normal Admin cannot approve payment
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: db.prisma,
        actorUserId: "owner-a",
        paymentId: payment.id,
        decision: "VERIFIED",
      }),
    ).rejects.toBeInstanceOf(SaasBillingAuthError);
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: db.prisma,
        actorUserId: "admin-a",
        paymentId: payment.id,
        decision: "VERIFIED",
      }),
    ).rejects.toBeInstanceOf(SaasBillingAuthError);

    // Super Admin verifies -> old TRIAL cancelled, single ACTIVE subscription activated, Account ACTIVE
    const approved = await verifySaasUpiPaymentByActor({
      prisma: db.prisma,
      actorUserId: "super-admin",
      paymentId: payment.id,
      decision: "VERIFIED",
    });
    expect(approved.status).toBe("VERIFIED");
    expect(approved.subscriptionId).toBeTruthy();
    expect(db.accounts.get(ACC_A)?.status).toBe("ACTIVE");
    const activeSubs = db.subscriptions.filter((s) => s.status === "ACTIVE");
    const trialSubs = db.subscriptions.filter((s) => s.status === "TRIAL");
    expect(activeSubs).toHaveLength(1);
    expect(trialSubs).toHaveLength(0);

    // Reusing the already-attached proof key after verification must fail with 409 PROOF_ALREADY_USED
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "B".repeat(32),
        screenshotStorageKey: validProofKey,
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
        storageAdapter: stubStorage,
      }),
    ).rejects.toMatchObject({ code: "PROOF_ALREADY_USED", statusCode: 409 });

    // Valid 32-character boundary UTR succeeds once prior pending is verified
    const payment32 = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "C".repeat(32),
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
      storageAdapter: stubStorage,
    });
    expect(payment32.utrNumber).toBe("C".repeat(32));

    // Duplicate approval rejected cleanly
    await expect(
      verifySaasUpiPaymentByActor({
        prisma: db.prisma,
        actorUserId: "super-admin",
        paymentId: payment.id,
        decision: "VERIFIED",
      }),
    ).rejects.toBeInstanceOf(SaasBillingConflictError);
  });

  it("serializes concurrent submissions with distinct UTRs and maps partial-unique P2002 to 409 PAYMENT_PENDING_VERIFICATION", async () => {
    const db = createInMemoryBillingPrisma();
    const configuredUpi = getSaasUpiConfig({
      vpa: "gymostest@okaxis",
      payeeName: "GymOS SaaS",
    });

    // Two concurrent submissions for same account with DIFFERENT UTRs -> exactly 1 PENDING, 1 rejected 409
    const race = await Promise.allSettled([
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTRCONCA000001",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
      }),
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTRCONCA000002",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
      }),
    ]);

    const fulfilled = race.filter((r) => r.status === "fulfilled");
    const rejected = race.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "PAYMENT_PENDING_VERIFICATION",
      statusCode: 409,
    });
    expect(db.acquiredLocks).toContain(`saas_upi_pending:${ACC_A}`);
    expect(db.payments.filter((p) => p.accountId === ACC_A && p.status === "PENDING")).toHaveLength(1);

    // Direct DB partial-unique P2002 (target=["accountId"]) must map to PAYMENT_PENDING_VERIFICATION, NOT PROOF_ALREADY_USED
    const { Prisma } = require("@prisma/client");
    const mockRaceDb = {
      ...db.prisma,
      $transaction: jest.fn(async () => {
        throw new Prisma.PrismaClientKnownRequestError("Unique pending payment violation", {
          code: "P2002",
          clientVersion: "6.19.2",
          meta: { target: ["accountId"] },
        });
      }),
    } as unknown as PrismaClient;

    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTRP2002MAP001",
        prismaClient: mockRaceDb,
        upiConfigOverride: configuredUpi,
      }),
    ).rejects.toMatchObject({
      code: "PAYMENT_PENDING_VERIFICATION",
      statusCode: 409,
    });
  });

  it("releases pending lock on REJECTED and VERIFIED so retries and subsequent renewals succeed", async () => {
    const db = createInMemoryBillingPrisma();
    const configuredUpi = getSaasUpiConfig({
      vpa: "gymostest@okaxis",
      payeeName: "GymOS SaaS",
    });

    // 1. Submit initial PENDING payment
    const first = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "UTRRETRY000001",
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
    });
    expect(first.status).toBe("PENDING");

    // 2. Sequential second attempt blocked while first is PENDING
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTRRETRY000002",
        prismaClient: db.prisma,
        upiConfigOverride: configuredUpi,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_PENDING_VERIFICATION", statusCode: 409 });

    // 3. Super Admin rejects first payment -> pending lock released -> retry succeeds
    const rejected = await verifySaasUpiPaymentByActor({
      prisma: db.prisma,
      actorUserId: "super-admin",
      paymentId: first.id,
      decision: "REJECTED",
      rejectionReason: "Unclear UTR reference",
    });
    expect(rejected.status).toBe("REJECTED");

    const retry = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "UTRRETRY000002",
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
    });
    expect(retry.status).toBe("PENDING");

    // 4. Super Admin verifies retry -> pending lock released -> subsequent renewal payment allowed
    const verified = await verifySaasUpiPaymentByActor({
      prisma: db.prisma,
      actorUserId: "super-admin",
      paymentId: retry.id,
      decision: "VERIFIED",
    });
    expect(verified.status).toBe("VERIFIED");

    const renewal = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "UTRRENEW000003",
      prismaClient: db.prisma,
      upiConfigOverride: configuredUpi,
    });
    expect(renewal.status).toBe("PENDING");
  });
});
