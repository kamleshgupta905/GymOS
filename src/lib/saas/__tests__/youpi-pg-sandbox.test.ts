/**
 * GymOS YouPI-PG Sandbox Integration & Adversarial Security Tests:
 * - H-1: V2 signature enforcement binding raw body + timestamp + deliveryId; V1-only replay rejected
 * - H-2: Concurrent Super Admin reconciliations / conflicting decisions + P2002 settled UTR -> 409
 * - H-3: Two-transaction CREATED -> PENDING binding race protection (webhook on CREATED rejected 409)
 * - M-1: SSRF / DNS rebinding / IPv4 & IPv6 literal/private/metadata / redirect / checkoutUrl validation
 * - M-2: Strict schema validation (no default currency/method, integer paise vs rupees cross-check)
 * - M-3: Plan capacity (maxLocations / maxMembers), expired trial, suspended account, tenant ownership
 * - M-4: Webhook UTR vs Super Admin reconciliation UTR mismatch flagged & audit-logged (409)
 * - Route-level tests executing Next App Router exports, durable rate limiter, entitlement, & RBAC
 *
 * NOTE: Prisma database queries and NextAuth session are backed by an in-memory stateful harness;
 * live PostgreSQL 16 execution is covered separately by scripts/validate-youpi-pg-sandbox-pg.ts.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { Prisma, type PrismaClient, type SaasPaymentOrderStatus } from "@prisma/client";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

import { auth } from "@/lib/auth";
import { prisma as singletonPrisma } from "@/lib/prisma";
import { enforceAccountOperation } from "@/lib/saas/entitlements";
import {
  assertYoupiPgSandboxConfig,
  getYoupiPgPublicSandboxStatus,
  isPublicRoutableIp,
  resolveAndValidatePinnedSandboxAddress,
  validateYoupiSandboxBaseUrl,
} from "@/lib/saas/youpi-pg/config";
import {
  parseRupeesStringToPaise,
  YoupiPgSandboxProvider,
} from "@/lib/saas/youpi-pg/provider";
import {
  createSandboxSaasOrder,
  decideSandboxOrderBySuperAdmin,
  isOrderEligibleForLiveFulfillment,
  processYoupiPgSandboxWebhook,
  reconcileSandboxOrderBySuperAdmin,
  SaasPaymentOrderError,
} from "@/lib/saas/payment-orders";
import {
  SaasPaymentProviderConfigError,
  SaasPaymentProviderError,
} from "@/lib/saas/payment-provider";
import {
  GET as getOwnerSandboxOrdersRoute,
  POST as postOwnerSandboxOrderRoute,
} from "@/app/api/saas/sandbox-orders/route";
import { POST as postYoupiWebhookRoute } from "@/app/api/webhooks/youpi-pg/route";
import { GET as getPlatformSandboxOrdersRoute } from "@/app/api/platform/sandbox-orders/route";
import { POST as postPlatformReconcileRoute } from "@/app/api/platform/sandbox-orders/[id]/reconcile/route";

const ACC_A = "00000000-0000-4000-8000-000000000a01";
const ACC_B = "00000000-0000-4000-8000-000000000b01";
const ACC_SUSPENDED = "00000000-0000-4000-8000-000000000c01";
const ACC_EXPIRED = "00000000-0000-4000-8000-000000000d01";

const VALID_STUB_ENV = {
  YOUPI_PG_SANDBOX_MODE: "true",
  YOUPI_PG_MODE: "sandbox-stub",
  YOUPI_PG_SANDBOX_MERCHANT_ID: "merchant_sandbox_001",
  YOUPI_PG_SANDBOX_API_KEY: "sbx_api_key_9f8e7d6c5b4a3210",
  YOUPI_PG_SANDBOX_WEBHOOK_SECRET:
    "sbx_webhook_secret_0123456789abcdef0123456789abcdef",
  YOUPI_PG_RECEIVING_ACCOUNT_REF: "SANDBOX-ACCT-REF-01",
};

const VALID_HTTP_ENV = {
  ...VALID_STUB_ENV,
  YOUPI_PG_MODE: "sandbox-http",
  YOUPI_PG_SANDBOX_BASE_URL: "https://sandbox-api.youpi.example",
  YOUPI_PG_ALLOWED_SANDBOX_HOSTS: "sandbox-api.youpi.example",
  YOUPI_PG_ALLOWED_CHECKOUT_ORIGINS: "https://sandbox-pay.youpi.example",
  YOUPI_PG_ALLOWED_RETURN_ORIGINS: "https://preview.gymos.example",
};

type AccountRec = {
  id: string;
  name: string;
  status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  isDemo: boolean;
  trialStartedAt: Date | null;
  trialExpiresAt: Date | null;
};

type OrderRow = {
  id: string;
  accountId: string;
  planId: string;
  subscriptionId: string | null;
  createdByUserId: string | null;
  provider: string;
  isSandbox: boolean;
  status: SaasPaymentOrderStatus;
  expectedAmountInr: number;
  expectedAmountPaise: number;
  currency: string;
  receivingAccountRef: string | null;
  providerSessionId: string | null;
  providerMethod: string | null;
  utrReference: string | null;
  idempotencyKey: string;
  settlementState: string;
  checkoutUrl: string | null;
  expiresAt: Date | null;
  lastEventAt: Date | null;
  reconciledAt: Date | null;
  reconciledByUserId: string | null;
  reconciliationNotes: string | null;
  verifiedAt: Date | null;
  verifiedByUserId: string | null;
  decisionReason: string | null;
  activatedSubscriptionId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type EventRow = {
  id: string;
  orderId: string;
  accountId: string;
  provider: string;
  deliveryId: string | null;
  eventType: string;
  fromStatus: SaasPaymentOrderStatus | null;
  toStatus: SaasPaymentOrderStatus | null;
  eventTimestamp: Date | null;
  signatureVerified: boolean;
  actorUserId: string | null;
  reason: string | null;
  summaryJson: unknown;
  createdAt: Date;
};

function matchesWhereField(val: unknown, cond: unknown): boolean {
  if (cond === undefined) return true;
  if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
    const obj = cond as Record<string, unknown>;
    if ("in" in obj && Array.isArray(obj.in)) {
      return obj.in.includes(val);
    }
    if ("not" in obj) {
      return obj.not === null ? val !== null && val !== undefined : val !== obj.not;
    }
  }
  return val === cond;
}

function matchesOrderWhere(o: OrderRow, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesOrderWhere(o, sub as Record<string, unknown>))) {
        return false;
      }
      continue;
    }
    if (!matchesWhereField((o as Record<string, unknown>)[k], cond)) {
      return false;
    }
  }
  return true;
}

function createStatefulOrderPrisma() {
  const now = new Date();
  const accounts: AccountRec[] = [
    {
      id: ACC_A,
      name: "Gym Alpha",
      status: "TRIAL",
      isDemo: false,
      trialStartedAt: new Date(now.getTime() - 3600_000),
      trialExpiresAt: new Date(now.getTime() + 47 * 3600_000),
    },
    {
      id: ACC_B,
      name: "Gym Beta",
      status: "TRIAL",
      isDemo: false,
      trialStartedAt: new Date(now.getTime() - 3600_000),
      trialExpiresAt: new Date(now.getTime() + 47 * 3600_000),
    },
    {
      id: ACC_SUSPENDED,
      name: "Gym Suspended",
      status: "SUSPENDED",
      isDemo: false,
      trialStartedAt: new Date(now.getTime() - 48 * 3600_000),
      trialExpiresAt: now,
    },
    {
      id: ACC_EXPIRED,
      name: "Gym Expired",
      status: "EXPIRED",
      isDemo: false,
      trialStartedAt: new Date(now.getTime() - 50 * 3600_000),
      trialExpiresAt: new Date(now.getTime() - 2 * 3600_000),
    },
  ];

  const plans = [
    {
      id: "plan-starter",
      slug: "starter-monthly",
      name: "Starter Monthly",
      priceInr: 799,
      billingCycleDays: 30,
      maxLocations: 1,
      maxMembers: 5,
      isActive: true,
    },
    {
      id: "plan-pro",
      slug: "pro-monthly",
      name: "Pro Monthly",
      priceInr: 1499,
      billingCycleDays: 30,
      maxLocations: 5,
      maxMembers: 500,
      isActive: true,
    },
    {
      id: "plan-trial",
      slug: "trial-pro-48h",
      name: "Trial 48h",
      priceInr: 0,
      billingCycleDays: 2,
      maxLocations: 5,
      maxMembers: null,
      isActive: false,
    },
  ];

  const users = [
    {
      id: "owner-a",
      name: "Owner A",
      email: "owner-a@gymos.test",
      accountId: ACC_A,
      isActive: true,
      isSuperAdmin: false,
    },
    {
      id: "owner-b",
      name: "Owner B",
      email: "owner-b@gymos.test",
      accountId: ACC_B,
      isActive: true,
      isSuperAdmin: false,
    },
    {
      id: "owner-susp",
      name: "Owner Susp",
      email: "owner-susp@gymos.test",
      accountId: ACC_SUSPENDED,
      isActive: true,
      isSuperAdmin: false,
    },
    {
      id: "owner-exp",
      name: "Owner Exp",
      email: "owner-exp@gymos.test",
      accountId: ACC_EXPIRED,
      isActive: true,
      isSuperAdmin: false,
    },
    {
      id: "staff-a",
      name: "Staff A",
      email: "staff-a@gymos.test",
      accountId: ACC_A,
      isActive: true,
      isSuperAdmin: false,
    },
    {
      id: "super-1",
      name: "Super 1",
      email: "super1@gymos.test",
      accountId: null,
      isActive: true,
      isSuperAdmin: true,
    },
    {
      id: "super-inactive",
      name: "Super Inactive",
      email: "super-off@gymos.test",
      accountId: null,
      isActive: false,
      isSuperAdmin: true,
    },
  ];

  const memberships = [
    { userId: "owner-a", accountId: ACC_A, role: "OWNER" as const, isActive: true },
    { userId: "owner-b", accountId: ACC_B, role: "OWNER" as const, isActive: true },
    { userId: "owner-susp", accountId: ACC_SUSPENDED, role: "OWNER" as const, isActive: true },
    { userId: "owner-exp", accountId: ACC_EXPIRED, role: "OWNER" as const, isActive: true },
    { userId: "staff-a", accountId: ACC_A, role: "MANAGER" as const, isActive: true },
  ];

  const gyms: Array<{ id: string; accountId: string }> = [
    { id: "gym-a1", accountId: ACC_A },
    { id: "gym-b1", accountId: ACC_B },
    { id: "gym-s1", accountId: ACC_SUSPENDED },
    { id: "gym-e1", accountId: ACC_EXPIRED },
  ];
  const members: Array<{ id: string; gymId: string; deletedAt: Date | null }> = [];
  const orders: OrderRow[] = [];
  const events: EventRow[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const subscriptions: Array<{
    id: string;
    accountId: string;
    planId: string;
    status: string;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    SaasPlan?: (typeof plans)[number];
  }> = [];
  const rateBuckets = new Map<string, { count: number; expiresAt: number }>();
  const activeOrderLocks = new Set<string>();
  const txCtxStorage = new AsyncLocalStorage<{
    undo: Array<() => void>;
    locks: Set<string>;
  }>();
  let seq = 1;
  let throwDbOutage = false;

  function recordTxUndo(fn: () => void) {
    const ctx = txCtxStorage.getStore();
    if (ctx) ctx.undo.push(fn);
  }

  function hydrateOrder(o: OrderRow) {
    const plan = plans.find((p) => p.id === o.planId) ?? null;
    const acc = accounts.find((a) => a.id === o.accountId) ?? null;
    const orderEvents = events
      .filter((e) => e.orderId === o.id)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      ...o,
      SaasPlan: plan ? { id: plan.id, slug: plan.slug, name: plan.name } : null,
      Account: acc
        ? { id: acc.id, name: acc.name, status: acc.status }
        : { id: o.accountId, name: "Workspace", status: "TRIAL" },
      Events: orderEvents,
    };
  }

  const client = {
    accounts,
    gyms,
    members,
    orders,
    events,
    auditLogs,
    subscriptions,
    rateBuckets,
    setDbOutage(flag: boolean) {
      throwDbOutage = flag;
    },
    $queryRaw: jest.fn(async (sqlObj: { strings?: readonly string[]; values?: unknown[] }) => {
      if (throwDbOutage) throw new Error("ECONNREFUSED PG16");
      const sql = (sqlObj.strings ?? []).join(" ");
      if (sql.includes('INSERT INTO "RateLimitBucket"')) {
        const key = String(sqlObj.values?.[0] ?? "rl");
        const windowMs = Number(sqlObj.values?.[1] ?? 60_000);
        const nowMs = Date.now();
        const prev = rateBuckets.get(key);
        const nextCount = !prev || prev.expiresAt <= nowMs ? 1 : prev.count + 1;
        const expiresAt = !prev || prev.expiresAt <= nowMs ? nowMs + windowMs : prev.expiresAt;
        rateBuckets.set(key, { count: nextCount, expiresAt });
        return [{ count: nextCount, windowExpiresAt: new Date(expiresAt) }];
      }
      if (sql.includes('FROM "Account"')) {
        const accId = String(sqlObj.values?.[0] ?? "");
        const acc = accounts.find((a) => a.id === accId);
        return acc ? [{ ...acc, dbNow: new Date() }] : [];
      }
      return [{ dbNow: new Date() }];
    }),
    $executeRaw: jest.fn(async (sqlObj: { strings?: readonly string[]; values?: unknown[] }) => {
      if (throwDbOutage) throw new Error("ECONNREFUSED PG16");
      const sql = (sqlObj?.strings ?? []).join(" ");
      if (sql.includes("pg_advisory_xact_lock")) {
        const key = String(sqlObj.values?.[0] ?? "lock");
        const ctx = txCtxStorage.getStore();
        while (!ctx?.locks.has(key) && activeOrderLocks.has(key)) {
          await new Promise((r) => setTimeout(r, 5));
        }
        activeOrderLocks.add(key);
        ctx?.locks.add(key);
      }
      return 1;
    }),
    $transaction: jest.fn(
      async <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
        if (throwDbOutage) throw new Error("ECONNREFUSED PG16");
        const ctx = {
          undo: [] as Array<() => void>,
          locks: new Set<string>(),
        };
        return await txCtxStorage.run(ctx, async () => {
          try {
            return await fn(client as unknown as Prisma.TransactionClient);
          } catch (err) {
            for (let i = ctx.undo.length - 1; i >= 0; i -= 1) {
              ctx.undo[i]!();
            }
            throw err;
          } finally {
            for (const k of ctx.locks) {
              activeOrderLocks.delete(k);
            }
          }
        });
      },
    ),
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        accounts.find((a) => a.id === where.id) ?? null,
      ),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        users.find((u) => u.id === where.id) ?? null,
      ),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) =>
        memberships
          .filter((m) => m.userId === where.userId)
          .map((m) => ({
            ...m,
            Account: accounts.find((a) => a.id === m.accountId)!,
          })),
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_accountId: { userId: string; accountId: string } };
        }) =>
          memberships.find(
            (m) =>
              m.userId === where.userId_accountId.userId &&
              m.accountId === where.userId_accountId.accountId,
          ) ?? null,
      ),
    },
    gym: {
      count: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        gyms.filter((g) => g.accountId === where.accountId).length,
      ),
    },
    member: {
      count: jest.fn(
        async ({
          where,
        }: {
          where: { Gym?: { accountId: string }; deletedAt?: null };
        }) =>
          members.filter((m) => {
            const gym = gyms.find((g) => g.id === m.gymId);
            return (
              (!where.Gym?.accountId || gym?.accountId === where.Gym.accountId) &&
              (where.deletedAt !== null || m.deletedAt === null)
            );
          }).length,
      ),
    },
    saasPlan: {
      findFirst: jest.fn(
        async ({ where }: { where: { OR: Array<{ id?: string; slug?: string }> } }) =>
          plans.find((p) =>
            where.OR.some(
              (cond) =>
                (cond.id && cond.id === p.id) || (cond.slug && cond.slug === p.slug),
            ),
          ) ?? null,
      ),
    },
    saasSubscription: {
      findFirst: jest.fn(
        async ({ where }: { where: { accountId?: string } }) =>
          subscriptions.find(
            (s) => !where.accountId || s.accountId === where.accountId,
          ) ?? null,
      ),
    },
    saasPaymentOrder: {
      findFirst: jest.fn(
        async ({ where }: { where?: Record<string, unknown> }) => {
          const hit = orders.find((o) => matchesOrderWhere(o, where));
          return hit ? hydrateOrder(hit) : null;
        },
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const hit = orders.find((o) => o.id === where.id);
        return hit ? hydrateOrder(hit) : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
        const hit = orders.find((o) => o.id === where.id);
        if (!hit) throw new Error("NOT_FOUND");
        return hydrateOrder(hit);
      }),
      findMany: jest.fn(async ({ where }: { where?: Record<string, unknown> }) =>
        orders.filter((o) => matchesOrderWhere(o, where)).map(hydrateOrder),
      ),
      count: jest.fn(async ({ where }: { where?: Record<string, unknown> }) =>
        orders.filter((o) => matchesOrderWhere(o, where)).length,
      ),
      create: jest.fn(async ({ data }: { data: Partial<OrderRow> }) => {
        const openStatuses: SaasPaymentOrderStatus[] = [
          "CREATED",
          "PENDING",
          "OBSERVED_SUCCESS",
          "RECONCILIATION_REQUIRED",
        ];
        if (
          openStatuses.includes(data.status as SaasPaymentOrderStatus) &&
          orders.some(
            (o) =>
              o.accountId === data.accountId && openStatuses.includes(o.status),
          )
        ) {
          throw new Prisma.PrismaClientKnownRequestError("Unique open order", {
            code: "P2002",
            clientVersion: "6.19.2",
          });
        }
        const createdNow = new Date();
        const row: OrderRow = {
          id: `ord_${seq++}`,
          accountId: data.accountId!,
          planId: data.planId!,
          subscriptionId: data.subscriptionId ?? null,
          createdByUserId: data.createdByUserId ?? null,
          provider: data.provider ?? "YOUPI_PG",
          isSandbox: data.isSandbox ?? true,
          status: data.status ?? "CREATED",
          expectedAmountInr: Number(data.expectedAmountInr ?? 0),
          expectedAmountPaise: data.expectedAmountPaise ?? 0,
          currency: data.currency ?? "INR",
          receivingAccountRef: data.receivingAccountRef ?? null,
          providerSessionId: data.providerSessionId ?? null,
          providerMethod: data.providerMethod ?? null,
          utrReference: data.utrReference ?? null,
          idempotencyKey: data.idempotencyKey!,
          settlementState: data.settlementState ?? "NOT_RECONCILED",
          checkoutUrl: data.checkoutUrl ?? null,
          expiresAt: data.expiresAt ?? null,
          lastEventAt: data.lastEventAt ?? null,
          reconciledAt: null,
          reconciledByUserId: null,
          reconciliationNotes: null,
          verifiedAt: null,
          verifiedByUserId: null,
          decisionReason: null,
          activatedSubscriptionId: null,
          createdAt: createdNow,
          updatedAt: createdNow,
        };
        orders.push(row);
        recordTxUndo(() => {
          const idx = orders.indexOf(row);
          if (idx >= 0) orders.splice(idx, 1);
        });
        return hydrateOrder(row);
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Partial<OrderRow>;
        }) => {
          const matching = orders.filter((o) => matchesOrderWhere(o, where));
          if (matching.length === 0) return { count: 0 };

          // Enforce partial unique settled UTR index (SaasPaymentOrder_settled_utr_key)
          for (const target of matching) {
            const nextStatus = data.status ?? target.status;
            const nextUtr = data.utrReference ?? target.utrReference;
            if (
              nextUtr &&
              (nextStatus === "RECONCILED" || nextStatus === "VERIFIED") &&
              orders.some(
                (other) =>
                  other.id !== target.id &&
                  other.utrReference === nextUtr &&
                  (other.status === "RECONCILED" || other.status === "VERIFIED"),
              )
            ) {
              throw new Prisma.PrismaClientKnownRequestError("Unique settled UTR", {
                code: "P2002",
                clientVersion: "6.19.2",
              });
            }
          }

          for (const target of matching) {
            const prev = { ...target };
            Object.assign(target, data, { updatedAt: new Date() });
            recordTxUndo(() => {
              Object.assign(target, prev);
            });
          }
          return { count: matching.length };
        },
      ),
    },
    saasPaymentOrderEvent: {
      findUnique: jest.fn(async ({ where }: { where: { deliveryId: string } }) =>
        events.find((e) => e.deliveryId === where.deliveryId) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: Partial<EventRow> }) => {
        if (
          data.deliveryId &&
          events.some((e) => e.deliveryId === data.deliveryId)
        ) {
          throw new Prisma.PrismaClientKnownRequestError("Duplicate deliveryId", {
            code: "P2002",
            clientVersion: "6.19.2",
          });
        }
        const ev: EventRow = {
          id: `evt_${seq++}`,
          orderId: data.orderId!,
          accountId: data.accountId!,
          provider: data.provider ?? "YOUPI_PG",
          deliveryId: data.deliveryId ?? null,
          eventType: data.eventType!,
          fromStatus: data.fromStatus ?? null,
          toStatus: data.toStatus ?? null,
          eventTimestamp: data.eventTimestamp ?? null,
          signatureVerified: Boolean(data.signatureVerified),
          actorUserId: data.actorUserId ?? null,
          reason: data.reason ?? null,
          summaryJson: data.summaryJson ?? null,
          createdAt: new Date(),
        };
        events.push(ev);
        recordTxUndo(() => {
          const idx = events.indexOf(ev);
          if (idx >= 0) events.splice(idx, 1);
        });
        return ev;
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data);
        recordTxUndo(() => {
          const idx = auditLogs.indexOf(data);
          if (idx >= 0) auditLogs.splice(idx, 1);
        });
        return { id: `audit_${seq++}`, ...data };
      }),
    },
  };

  return client;
}

function attachStatefulSingletonPrisma(fakeDb: ReturnType<typeof createStatefulOrderPrisma>) {
  for (const key of [
    "$queryRaw",
    "$executeRaw",
    "$transaction",
    "account",
    "user",
    "accountMembership",
    "gym",
    "member",
    "saasPlan",
    "saasSubscription",
    "saasPaymentOrder",
    "saasPaymentOrderEvent",
    "auditLog",
  ] as const) {
    Object.defineProperty(singletonPrisma, key, {
      value: fakeDb[key],
      configurable: true,
      writable: true,
    });
  }
}

function signWebhookV2(
  secret: string,
  rawBody: string,
  timestampMs: number,
  deliveryId: string,
  event: string,
  includeV1 = true,
) {
  const sigV2 =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${timestampMs}.${rawBody}`, "utf8")
      .digest("hex");
  const sigV1 =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return {
    ...(includeV1 ? { "x-gateway-signature": sigV1 } : {}),
    "x-gateway-signature-v2": sigV2,
    "x-gateway-timestamp": String(timestampMs),
    "x-gateway-delivery-id": deliveryId,
    "x-gateway-event": event,
  };
}

describe("YouPI-PG Hardened Sandbox Security & Correctness", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  describe("1. M-1 SSRF, DNS pinning, redirect blocking & checkoutUrl origin validation", () => {
    it("rejects non-HTTPS, localhost, RFC1918, metadata, IPv6 private/mapped IPs, and un-allowlisted hosts", () => {
      const hosts = ["sandbox-api.youpi.example"];
      expect(() =>
        validateYoupiSandboxBaseUrl("http://sandbox-api.youpi.example", hosts),
      ).toThrow(/https:\/\//i);
      expect(() =>
        validateYoupiSandboxBaseUrl("https://localhost", ["localhost"]),
      ).toThrow();
      expect(() =>
        validateYoupiSandboxBaseUrl("https://169.254.169.254", hosts),
      ).toThrow(SaasPaymentProviderConfigError);
      expect(() =>
        validateYoupiSandboxBaseUrl("https://evil.attacker.example", hosts),
      ).toThrow(/YOUPI_PG_ALLOWED_SANDBOX_HOSTS/);

      expect(isPublicRoutableIp("127.0.0.1")).toBe(false);
      expect(isPublicRoutableIp("10.0.0.1")).toBe(false);
      expect(isPublicRoutableIp("172.16.0.1")).toBe(false);
      expect(isPublicRoutableIp("192.168.1.1")).toBe(false);
      expect(isPublicRoutableIp("169.254.169.254")).toBe(false);
      expect(isPublicRoutableIp("100.64.0.1")).toBe(false);
      expect(isPublicRoutableIp("224.0.0.1")).toBe(false);
      expect(isPublicRoutableIp("::1")).toBe(false);
      expect(isPublicRoutableIp("::ffff:127.0.0.1")).toBe(false);
      expect(isPublicRoutableIp("::ffff:7f00:0001")).toBe(false);
      expect(isPublicRoutableIp("fe80::1")).toBe(false);
      expect(isPublicRoutableIp("fc00::1")).toBe(false);
      expect(isPublicRoutableIp("93.184.216.34")).toBe(true);
    });

    it("blocks DNS rebinding before outbound transport is ever invoked and enforces checkoutUrl origin", async () => {
      const transportSpy = jest.fn();
      const rebindProvider = new YoupiPgSandboxProvider({
        envOverride: VALID_HTTP_ENV,
        dnsLookupImpl: async () => [{ address: "169.254.169.254", family: 4 }],
        transport: transportSpy,
      });

      await expect(
        rebindProvider.createSandboxOrder({
          orderId: "ord_1",
          accountId: ACC_A,
          planSlug: "starter-monthly",
          planName: "Starter",
          amountInr: 799,
          amountPaise: 79900,
          currency: "INR",
          idempotencyKey: "idem_1",
        }),
      ).rejects.toThrow(/non-public IP/i);
      expect(transportSpy).not.toHaveBeenCalled();

      // Malicious checkoutUrl origin rejected even when DNS + HTTP return 201
      const maliciousCheckoutProvider = new YoupiPgSandboxProvider({
        envOverride: VALID_HTTP_ENV,
        dnsLookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async () => ({
          status: 201,
          rawText: JSON.stringify({
            paymentId: "yp_1",
            orderId: "ord_1",
            merchantId: VALID_HTTP_ENV.YOUPI_PG_SANDBOX_MERCHANT_ID,
            amountPaise: 79900,
            currency: "INR",
            status: "ACTIVE",
            checkoutUrl: "https://phishing.attacker.example/checkout/yp_1",
          }),
        }),
      });
      await expect(
        maliciousCheckoutProvider.createSandboxOrder({
          orderId: "ord_1",
          accountId: ACC_A,
          planSlug: "starter-monthly",
          planName: "Starter",
          amountInr: 799,
          amountPaise: 79900,
          currency: "INR",
          idempotencyKey: "idem_1",
        }),
      ).rejects.toThrow(/checkoutUrl origin/i);

      // Valid DNS-pinned sandbox-http 201 response succeeds cleanly
      const validHttpProvider = new YoupiPgSandboxProvider({
        envOverride: VALID_HTTP_ENV,
        dnsLookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async (req) => {
          expect(req.pinnedAddress.address).toBe("93.184.216.34");
          return {
            status: 201,
            rawText: JSON.stringify({
              paymentId: "yp_1",
              orderId: "ord_1",
              merchantId: VALID_HTTP_ENV.YOUPI_PG_SANDBOX_MERCHANT_ID,
              amount: "799.00",
              amountPaise: 79900,
              currency: "INR",
              status: "ACTIVE",
              checkoutUrl: "https://sandbox-pay.youpi.example/checkout/yp_1",
            }),
          };
        },
      });
      const res = await validHttpProvider.createSandboxOrder({
        orderId: "ord_1",
        accountId: ACC_A,
        planSlug: "starter-monthly",
        planName: "Starter",
        amountInr: 799,
        amountPaise: 79900,
        currency: "INR",
        idempotencyKey: "idem_1",
      });
      expect(res.mode).toBe("sandbox-http");
      expect(res.checkoutUrl).toBe("https://sandbox-pay.youpi.example/checkout/yp_1");
      await expect(
        resolveAndValidatePinnedSandboxAddress("sandbox-api.youpi.example", async () => [
          { address: "10.0.0.8", family: 4 },
        ]),
      ).rejects.toThrow(/non-public IP/);
    });
  });

  describe("2. H-1 Webhook Replay & M-2 Strict Schema Validation", () => {
    it("rejects captured V1-only replay attack with forged headers/no JSON timestamp, forged V2, stale/future ts, and missing currency/method", async () => {
      const provider = new YoupiPgSandboxProvider({ envOverride: VALID_STUB_ENV });
      const nowMs = 1_764_000_000_000;

      // Exact captured V1 replay scenario from audit: body lacks timestamp/deliveryId, only V1 header sent
      const capturedV1Body = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        paymentId: "youpi_1",
        orderId: "ord_1",
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      const v1Sig =
        "sha256=" +
        crypto
          .createHmac("sha256", VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET)
          .update(capturedV1Body, "utf8")
          .digest("hex");

      await expect(
        provider.verifyAndParseWebhook({
          rawBody: capturedV1Body,
          headers: {
            "x-gateway-signature": v1Sig,
            "x-gateway-timestamp": String(nowMs),
            "x-gateway-delivery-id": "forged-fresh-delivery-id",
            "x-gateway-event": "OBSERVED_SUCCESS",
          },
          nowMs,
        }),
      ).rejects.toThrow(/X-Gateway-Signature-V2 is required/);

      // Missing currency & unsupported method must fail schema (no silent defaults)
      const missingCurrencyBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-1",
        timestamp: nowMs,
        paymentId: "yp_1",
        orderId: "ord_1",
        amountPaise: 79900,
        method: "UPI",
      });
      await expect(
        provider.verifyAndParseWebhook({
          rawBody: missingCurrencyBody,
          headers: signWebhookV2(
            VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
            missingCurrencyBody,
            nowMs,
            "del-1",
            "OBSERVED_SUCCESS",
          ),
          nowMs,
        }),
      ).rejects.toThrow(/schema validation/);

      // Amount string disagreeing with amountPaise fails strict cross-check
      expect(() => parseRupeesStringToPaise("799.999")).toThrow();
      const badAmtBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-2",
        timestamp: nowMs,
        paymentId: "yp_1",
        orderId: "ord_1",
        amount: "799.01",
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      await expect(
        provider.verifyAndParseWebhook({
          rawBody: badAmtBody,
          headers: signWebhookV2(
            VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
            badAmtBody,
            nowMs,
            "del-2",
            "OBSERVED_SUCCESS",
          ),
          nowMs,
        }),
      ).rejects.toThrow(/disagrees with amountPaise/);

      // Merchant ID mismatch rejected
      const wrongMerchantBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-3",
        timestamp: nowMs,
        merchantId: "other_merchant",
        paymentId: "yp_1",
        orderId: "ord_1",
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      await expect(
        provider.verifyAndParseWebhook({
          rawBody: wrongMerchantBody,
          headers: signWebhookV2(
            VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
            wrongMerchantBody,
            nowMs,
            "del-3",
            "OBSERVED_SUCCESS",
          ),
          nowMs,
        }),
      ).rejects.toThrow(/merchantId does not match/);

      // Future timestamp beyond 5m rejected
      const futureTs = nowMs + 10 * 60 * 1000;
      const futureBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-future",
        timestamp: futureTs,
        paymentId: "yp_1",
        orderId: "ord_1",
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      await expect(
        provider.verifyAndParseWebhook({
          rawBody: futureBody,
          headers: signWebhookV2(
            VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
            futureBody,
            futureTs,
            "del-future",
            "OBSERVED_SUCCESS",
          ),
          nowMs,
        }),
      ).rejects.toThrow(/outside the freshness/);
    });
  });

  describe("3. H-2 Concurrency, H-3 Session Binding Race, M-3 Plan Capacity, M-4 UTR Mismatch", () => {
    it("rejects webhooks arriving on CREATED before providerSessionId is bound (H-3)", async () => {
      const db = createStatefulOrderPrisma();
      const stubProvider = new YoupiPgSandboxProvider({ envOverride: VALID_STUB_ENV });
      const createdRow = await db.saasPaymentOrder.create({
        data: {
          accountId: ACC_A,
          planId: "plan-starter",
          createdByUserId: "owner-a",
          provider: "YOUPI_PG",
          isSandbox: true,
          status: "CREATED",
          expectedAmountInr: 799,
          expectedAmountPaise: 79900,
          currency: "INR",
          idempotencyKey: "idem_created_race",
          providerSessionId: null,
        },
      });

      const nowMs = Date.now();
      const body = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-early",
        timestamp: nowMs,
        paymentId: "attacker_injected_session",
        orderId: createdRow.id,
        amountPaise: 79900,
        currency: "INR",
        method: "MANUAL_UPI",
      });

      await expect(
        processYoupiPgSandboxWebhook({
          rawBody: body,
          headers: signWebhookV2(
            VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
            body,
            nowMs,
            "del-early",
            "OBSERVED_SUCCESS",
          ),
          prismaClient: db as unknown as PrismaClient,
          provider: stubProvider,
          nowMs,
        }),
      ).rejects.toThrow(/not yet bound/);

      expect(db.orders[0]?.providerSessionId).toBeNull();
      expect(db.orders[0]?.status).toBe("CREATED");
    });

    it("serializes concurrent Super Admin reconciliations/decisions (H-2) and flags UTR mismatches without silent overwrite (M-4)", async () => {
      const db = createStatefulOrderPrisma();
      const provider = new YoupiPgSandboxProvider({ envOverride: VALID_STUB_ENV });
      const orderA = await createSandboxSaasOrder({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "starter-monthly",
        prismaClient: db as unknown as PrismaClient,
        provider,
      });

      const nowMs = Date.now();
      const bodyA = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        settlementState: "NOT_RECONCILED",
        deliveryId: "del-race-a",
        timestamp: nowMs,
        paymentId: orderA.providerSessionId,
        orderId: orderA.id,
        amountPaise: orderA.expectedAmountPaise,
        currency: "INR",
        method: "MANUAL_UPI",
        utr: "UTR1111222233",
      });
      await processYoupiPgSandboxWebhook({
        rawBody: bodyA,
        headers: signWebhookV2(
          VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
          bodyA,
          nowMs,
          "del-race-a",
          "OBSERVED_SUCCESS",
        ),
        prismaClient: db as unknown as PrismaClient,
        provider,
        nowMs,
      });

      // M-4: Mismatched UTR cannot mark RECONCILED, records investigation & audit log
      await expect(
        reconcileSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          utrReference: "UTR9999888877",
          reason: "Statement shows different UTR",
          prismaClient: db as unknown as PrismaClient,
        }),
      ).rejects.toThrow(/does not match webhook-observed UTR/);

      expect(db.orders[0]?.status).toBe("RECONCILIATION_REQUIRED");
      expect(db.orders[0]?.settlementState).toBe("UTR_MISMATCH_INVESTIGATION");
      expect(db.orders[0]?.utrReference).toBe("UTR1111222233");
      expect(
        db.events.some((e) => e.eventType === "SUPER_ADMIN_UTR_MISMATCH_DETECTED"),
      ).toBe(true);
      expect(
        db.auditLogs.some((a) => a.action === "saas_sandbox_order_utr_mismatch"),
      ).toBe(true);

      // H-2: Two concurrent Super Admin reconciliations with matching UTR -> exactly 1 wins
      const reconRace = await Promise.allSettled([
        reconcileSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          utrReference: "UTR1111222233",
          reason: "Bank statement line confirmed #1",
          prismaClient: db as unknown as PrismaClient,
        }),
        reconcileSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          utrReference: "UTR1111222233",
          reason: "Bank statement line confirmed #2",
          prismaClient: db as unknown as PrismaClient,
        }),
      ]);
      expect(reconRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(reconRace.filter((r) => r.status === "rejected")).toHaveLength(1);
      expect(
        db.events.filter((e) => e.eventType === "SUPER_ADMIN_RECONCILED"),
      ).toHaveLength(1);
      expect(
        db.auditLogs.filter((a) => a.action === "saas_sandbox_order_reconciled"),
      ).toHaveLength(1);

      // Repeated reconciliation fails 409
      await expect(
        reconcileSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          utrReference: "UTR1111222233",
          reason: "Repeat attempt",
          prismaClient: db as unknown as PrismaClient,
        }),
      ).rejects.toThrow(/Cannot reconcile order in status 'RECONCILED'/);

      // H-2: Conflicting concurrent VERIFY_SANDBOX vs REJECT -> exactly 1 wins
      const decisionRace = await Promise.allSettled([
        decideSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          decision: "VERIFY_SANDBOX",
          reason: "Verified sandbox flow",
          prismaClient: db as unknown as PrismaClient,
        }),
        decideSandboxOrderBySuperAdmin({
          orderId: orderA.id,
          actorUserId: "super-1",
          decision: "REJECT",
          reason: "Conflicting reject",
          prismaClient: db as unknown as PrismaClient,
        }),
      ]);
      expect(decisionRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(decisionRace.filter((r) => r.status === "rejected")).toHaveLength(1);
      expect(db.subscriptions).toHaveLength(0);

      // H-2: P2002 settled UTR collision across Account B -> controlled 409 DUPLICATE_SETTLED_UTR
      const orderB = await createSandboxSaasOrder({
        accountId: ACC_B,
        actorUserId: "owner-b",
        planIdentifier: "starter-monthly",
        prismaClient: db as unknown as PrismaClient,
        provider,
      });
      const bodyB = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-race-b",
        timestamp: nowMs,
        paymentId: orderB.providerSessionId,
        orderId: orderB.id,
        amountPaise: orderB.expectedAmountPaise,
        currency: "INR",
        method: "MANUAL_UPI",
      });
      await processYoupiPgSandboxWebhook({
        rawBody: bodyB,
        headers: signWebhookV2(
          VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
          bodyB,
          nowMs,
          "del-race-b",
          "OBSERVED_SUCCESS",
        ),
        prismaClient: db as unknown as PrismaClient,
        provider,
        nowMs,
      });

      await expect(
        reconcileSandboxOrderBySuperAdmin({
          orderId: orderB.id,
          actorUserId: "super-1",
          utrReference: "UTR1111222233",
          reason: "Attempted UTR reuse across tenants",
          prismaClient: db as unknown as PrismaClient,
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: "DUPLICATE_SETTLED_UTR",
      });
    });

    it("enforces M-3 plan capacity (maxLocations/maxMembers), suspended block, expired trial BILLING allowance vs write block, and unauthorized tenant", async () => {
      const db = createStatefulOrderPrisma();
      const provider = new YoupiPgSandboxProvider({ envOverride: VALID_STUB_ENV });

      // Suspended workspace blocked
      await expect(
        createSandboxSaasOrder({
          accountId: ACC_SUSPENDED,
          actorUserId: "owner-susp",
          planIdentifier: "starter-monthly",
          prismaClient: db as unknown as PrismaClient,
          provider,
        }),
      ).rejects.toMatchObject({ statusCode: 403, code: "ACCOUNT_SUSPENDED" });

      // Unauthorized tenant staff (MANAGER) blocked
      await expect(
        createSandboxSaasOrder({
          accountId: ACC_A,
          actorUserId: "staff-a",
          planIdentifier: "starter-monthly",
          prismaClient: db as unknown as PrismaClient,
          provider,
        }),
      ).rejects.toMatchObject({ statusCode: 403, code: "OWNER_REQUIRED" });

      // Over maxLocations on starter-monthly (limit 1, add 2nd branch) -> blocked 409
      db.gyms.push({ id: "gym-a2", accountId: ACC_A });
      await expect(
        createSandboxSaasOrder({
          accountId: ACC_A,
          actorUserId: "owner-a",
          planIdentifier: "starter-monthly",
          prismaClient: db as unknown as PrismaClient,
          provider,
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: "PLAN_LIMIT_EXCEEDED" });

      // Pro plan (limit 5 locations) within limit succeeds
      const proOrder = await createSandboxSaasOrder({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        prismaClient: db as unknown as PrismaClient,
        provider,
      });
      expect(proOrder.expectedAmountInr).toBe(1499);

      // Over maxMembers on starter-monthly (limit 5, add 6 active members to gym-b1) -> blocked 409
      for (let i = 0; i < 6; i++) {
        db.members.push({ id: `m-b-${i}`, gymId: "gym-b1", deletedAt: null });
      }
      await expect(
        createSandboxSaasOrder({
          accountId: ACC_B,
          actorUserId: "owner-b",
          planIdentifier: "starter-monthly",
          prismaClient: db as unknown as PrismaClient,
          provider,
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: "PLAN_LIMIT_EXCEEDED" });

      // Expired trial allows BILLING order creation while operational writes stay blocked (402)
      const expWriteBlock = await enforceAccountOperation({
        accountId: ACC_EXPIRED,
        category: "GYM_OPERATIONAL_WRITE",
        prismaClient: db as unknown as PrismaClient,
      });
      expect(expWriteBlock?.status).toBe(402);

      const expOrder = await createSandboxSaasOrder({
        accountId: ACC_EXPIRED,
        actorUserId: "owner-exp",
        planIdentifier: "starter-monthly",
        prismaClient: db as unknown as PrismaClient,
        provider,
      });
      expect(expOrder.status).toBe("PENDING");
    });
  });

  describe("4. Real Next Route Entrypoints, Durable Rate Limit, Out-of-Order Events & DB Outage", () => {
    it("exercises real route handlers (owner, webhook, Super Admin), out-of-order events, and DB outage fail-closed", async () => {
      const db = createStatefulOrderPrisma();
      attachStatefulSingletonPrisma(db);
      Object.assign(process.env, VALID_STUB_ENV);

      // 1. Real owner POST /api/saas/sandbox-orders + forged browser field rejection
      (auth as jest.Mock).mockResolvedValue({
        user: { id: "owner-a", isSuperAdmin: false },
      });

      const forgedRes = await postOwnerSandboxOrderRoute(
        new NextRequest("http://localhost:3000/api/saas/sandbox-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.1" },
          body: JSON.stringify({
            planId: "starter-monthly",
            status: "VERIFIED",
            amountInr: 1,
          }),
        }),
      );
      expect(forgedRes.status).toBe(400);

      const createRes = await postOwnerSandboxOrderRoute(
        new NextRequest("http://localhost:3000/api/saas/sandbox-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.2" },
          body: JSON.stringify({ planId: "starter-monthly" }),
        }),
      );
      expect(createRes.status).toBe(201);
      const createdPayload = await createRes.json();
      const orderId = createdPayload.order.id as string;
      const providerSessionId = createdPayload.order.providerSessionId as string;

      // Cross-tenant isolation on real GET /api/saas/sandbox-orders
      (auth as jest.Mock).mockResolvedValue({
        user: { id: "owner-b", isSuperAdmin: false },
      });
      const ownerBGet = await getOwnerSandboxOrdersRoute(
        new NextRequest("http://localhost:3000/api/saas/sandbox-orders", {
          headers: { "x-account-id": ACC_A },
        }),
      );
      const ownerBData = await ownerBGet.json();
      expect(ownerBGet.status).toBe(200);
      expect(ownerBData.orders).toHaveLength(0);

      // 2. Real POST /api/webhooks/youpi-pg out-of-order FAILED -> late OBSERVED_SUCCESS stays FAILED
      const nowMs = Date.now();
      const failBody = JSON.stringify({
        event: "FAILED",
        deliveryId: "del-fail-first",
        timestamp: nowMs,
        paymentId: providerSessionId,
        orderId,
        amountPaise: 79900,
        currency: "INR",
        method: "MANUAL_UPI",
      });
      const failRes = await postYoupiWebhookRoute(
        new NextRequest("http://localhost:3000/api/webhooks/youpi-pg", {
          method: "POST",
          headers: {
            ...signWebhookV2(
              VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
              failBody,
              nowMs,
              "del-fail-first",
              "FAILED",
            ),
            "x-forwarded-for": "198.51.100.10",
          },
          body: failBody,
        }),
      );
      expect(failRes.status).toBe(200);
      expect(db.orders[0]?.status).toBe("FAILED");

      const lateObsBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-late-obs",
        timestamp: nowMs,
        paymentId: providerSessionId,
        orderId,
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      const lateObsRes = await postYoupiWebhookRoute(
        new NextRequest("http://localhost:3000/api/webhooks/youpi-pg", {
          method: "POST",
          headers: {
            ...signWebhookV2(
              VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
              lateObsBody,
              nowMs,
              "del-late-obs",
              "OBSERVED_SUCCESS",
            ),
            "x-forwarded-for": "198.51.100.11",
          },
          body: lateObsBody,
        }),
      );
      expect(lateObsRes.status).toBe(200);
      expect(db.orders[0]?.status).toBe("FAILED");

      // 3. DB outage fails closed (500) on webhook route
      db.setDbOutage(true);
      const outageBody = JSON.stringify({
        event: "OBSERVED_SUCCESS",
        deliveryId: "del-outage",
        timestamp: nowMs,
        paymentId: providerSessionId,
        orderId,
        amountPaise: 79900,
        currency: "INR",
        method: "UPI",
      });
      const outageRes = await postYoupiWebhookRoute(
        new NextRequest("http://localhost:3000/api/webhooks/youpi-pg", {
          method: "POST",
          headers: {
            ...signWebhookV2(
              VALID_STUB_ENV.YOUPI_PG_SANDBOX_WEBHOOK_SECRET,
              outageBody,
              nowMs,
              "del-outage",
              "OBSERVED_SUCCESS",
            ),
            "x-forwarded-for": "198.51.100.12",
          },
          body: outageBody,
        }),
      );
      expect(outageRes.status).toBe(500);
      db.setDbOutage(false);

      // 4. Super Admin GET /api/platform/sandbox-orders & POST reconcile RBAC
      (auth as jest.Mock).mockResolvedValue({
        user: { id: "owner-a", isSuperAdmin: false },
      });
      const forbiddenList = await getPlatformSandboxOrdersRoute(
        new NextRequest("http://localhost:3000/api/platform/sandbox-orders"),
      );
      expect(forbiddenList.status).toBe(403);

      (auth as jest.Mock).mockResolvedValue({
        user: { id: "super-1", isSuperAdmin: true },
      });
      const superList = await getPlatformSandboxOrdersRoute(
        new NextRequest("http://localhost:3000/api/platform/sandbox-orders"),
      );
      expect(superList.status).toBe(200);

      const badStateReconcile = await postPlatformReconcileRoute(
        new NextRequest(
          `http://localhost:3000/api/platform/sandbox-orders/${orderId}/reconcile`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.20",
            },
            body: JSON.stringify({
              action: "RECONCILE",
              utrReference: "UTR1234567890",
              reason: "Valid audit reason",
            }),
          },
        ),
        { params: Promise.resolve({ id: orderId }) },
      );
      expect(badStateReconcile.status).toBe(409);

      // 5. Fulfillment eligibility invariant check
      expect(
        isOrderEligibleForLiveFulfillment(
          {
            isSandbox: false,
            status: "RECONCILED",
            reconciledAt: new Date(),
            reconciledByUserId: "super-1",
            createdByUserId: "owner-a",
          },
          { id: "super-1", isActive: true, isSuperAdmin: true },
        ).eligible,
      ).toBe(true);
      expect(
        getYoupiPgPublicSandboxStatus({ YOUPI_PG_SANDBOX_MODE: "false" }).sandboxEnabled,
      ).toBe(false);
    });

    it("never exposes server-only YouPI-PG secret names in client UI bundles", () => {
      const clientFiles = [
        "src/components/saas/YoupiSandboxOrderCard.tsx",
        "src/components/saas/OwnerBillingConsole.tsx",
        "src/components/platform/SuperAdminSandboxOrdersTab.tsx",
      ];
      for (const rel of clientFiles) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        expect(content).not.toContain("YOUPI_PG_SANDBOX_API_KEY");
        expect(content).not.toContain("YOUPI_PG_SANDBOX_WEBHOOK_SECRET");
        expect(content).not.toContain("@/lib/saas/youpi-pg/config");
      }
      expect(() =>
        assertYoupiPgSandboxConfig({ ...VALID_STUB_ENV, YOUPI_PG_LIVE_MODE: "true" }),
      ).toThrow(/prohibited/i);
    });
  });
});
