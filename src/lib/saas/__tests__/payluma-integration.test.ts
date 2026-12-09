import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

import {
  assertPaylumaConfig,
  getPaylumaPaymentAvailability,
  isPaylumaConfigured,
  PaylumaSaasProvider,
} from "@/lib/saas/payluma/provider";
import {
  createLiveYoupiSaasOrder,
  listLiveYoupiOrdersForAccount,
  processPaylumaLiveWebhook,
} from "@/lib/saas/payment-orders";

const PAYLUMA_TEST_ENV = {
  PAYLUMA_API_KEY: "sk_live_testkey_9876543210abcdef",
  PAYLUMA_WEBHOOK_SECRET: "whsec_payluma_secret_0123456789abcdef0123456789",
  PAYLUMA_ALLOWED_RETURN_ORIGINS: "https://gymos-roan.vercel.app",
};

const PUBLIC_DNS = async () => [{ address: "104.21.49.23", family: 4 as const }];

function signPayluma(secret: string, rawBody: string, tsSeconds: number, event: string) {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${tsSeconds}.${rawBody}`, "utf8")
    .digest("hex");
  return {
    "payluma-signature": `t=${tsSeconds},v1=${sig}`,
    "payluma-event": event,
  };
}

describe("Payluma UPI gateway integration", () => {
  it("validates API keys, availability checks (/api/v1/me), and paused reasons", async () => {
    expect(isPaylumaConfigured({ PAYLUMA_API_KEY: "sk_live_testkey_9876543210abcdef" })).toBe(true);
    expect(isPaylumaConfigured({ PAYLUMA_API_KEY: "sk_live_testkey_9876543210abcdef", PAYLUMA_ENABLED: "false" })).toBe(false);

    const cfg = assertPaylumaConfig(PAYLUMA_TEST_ENV);
    expect(cfg.baseUrl).toBe("https://payluma.in");
    expect(cfg.mode).toBe("live");

    const ready = await getPaylumaPaymentAvailability({
      envOverride: PAYLUMA_TEST_ENV,
      dnsLookupImpl: PUBLIC_DNS,
      transport: async () => ({
        status: 200,
        rawText: JSON.stringify({
          merchant: { id: "m_1", name: "GymOS" },
          mode: "live",
          can_accept_payments: true,
          blocked_reason: null,
          webhook_secret: PAYLUMA_TEST_ENV.PAYLUMA_WEBHOOK_SECRET,
        }),
      }),
    });
    expect(ready).toMatchObject({ provider: "PAYLUMA", state: "READY", available: true });

    const paused = await getPaylumaPaymentAvailability({
      envOverride: PAYLUMA_TEST_ENV,
      dnsLookupImpl: PUBLIC_DNS,
      transport: async () => ({
        status: 200,
        rawText: JSON.stringify({
          merchant: { id: "m_1", name: "GymOS" },
          mode: "live",
          can_accept_payments: false,
          blocked_reason: "Complete website verification in Payluma onboarding.",
        }),
      }),
    });
    expect(paused).toMatchObject({
      provider: "PAYLUMA",
      state: "VERIFICATION_OFFLINE",
      available: false,
      message: "Complete website verification in Payluma onboarding.",
    });
  });

  it("creates Payluma SaaS order, verifies webhook signature, and activates subscription idempotently", async () => {
    const accountId = "00000000-0000-4000-8000-000000000p01";
    const orders: Record<string, Record<string, unknown>> = {};
    const events: Array<Record<string, unknown>> = [];
    const subscriptions: Record<string, Record<string, unknown>> = {};
    let accountStatus = "TRIAL";

    const mockPrisma = {
      account: {
        findUnique: jest.fn(async () => ({
          id: accountId,
          status: accountStatus,
          isDemo: false,
          trialStartedAt: new Date("2026-12-01T00:00:00.000Z"),
          trialExpiresAt: new Date("2026-12-03T00:00:00.000Z"),
        })),
        update: jest.fn(async ({ data }: { data: { status: string } }) => {
          accountStatus = data.status;
          return { id: accountId, status: accountStatus };
        }),
      },
      accountMembership: {
        findFirst: jest.fn(async () => ({
          accountId,
          userId: "owner-p1",
          role: "OWNER",
          isActive: true,
        })),
        findUnique: jest.fn(async () => ({
          accountId,
          userId: "owner-p1",
          role: "OWNER",
          isActive: true,
        })),
      },
      user: {
        findUnique: jest.fn(async () => ({
          id: "owner-p1",
          isActive: true,
          isSuperAdmin: false,
        })),
      },
      saasPlan: {
        findFirst: jest.fn(async () => ({
          id: "plan-starter",
          slug: "starter-monthly",
          name: "Starter Monthly",
          priceInr: 999,
          billingCycleDays: 30,
          maxMembers: 150,
          maxLocations: 1,
          isActive: true,
        })),
      },
      gym: { count: jest.fn(async () => 1) },
      member: { count: jest.fn(async () => 0) },
      saasSubscription: {
        findFirst: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 1 })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id = `sub_${Object.keys(subscriptions).length + 1}`;
          subscriptions[id] = { id, ...data };
          return subscriptions[id];
        }),
      },
      saasPaymentOrder: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () =>
          Object.values(orders).map((row) => ({
            ...row,
            SaasPlan: { slug: "starter-monthly", name: "Starter Monthly" },
            Events: events.filter((e) => e.orderId === row.id),
          })),
        ),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const row = orders[where.id];
          if (!row) return null;
          return {
            ...row,
            SaasPlan: {
              id: "plan-starter",
              slug: "starter-monthly",
              name: "Starter Monthly",
              billingCycleDays: 30,
              maxMembers: 150,
              maxLocations: 1,
            },
            Events: events.filter((e) => e.orderId === where.id),
          };
        }),
        findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
          const row = orders[where.id];
          if (!row) throw new Error("Not found");
          return {
            ...row,
            SaasPlan: { id: "plan-starter", slug: "starter-monthly", name: "Starter Monthly" },
            Events: events.filter((e) => e.orderId === where.id),
          };
        }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id = "ord_saas_payluma_1";
          const created = {
            id,
            ...data,
            createdAt: new Date(),
            SaasPlan: { id: "plan-starter", slug: "starter-monthly", name: "Starter Monthly" },
            Events: [],
          };
          orders[id] = created;
          return created;
        }),
        updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const cur = orders[where.id];
          if (!cur) return { count: 0 };
          Object.assign(cur, data);
          return { count: 1 };
        }),
      },
      saasPaymentOrderEvent: {
        findUnique: jest.fn(async ({ where }: { where: { deliveryId?: string } }) =>
          events.find((e) => e.deliveryId === where.deliveryId) ?? null,
        ),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const ev = { id: `ev_${events.length + 1}`, createdAt: new Date(), ...data };
          events.push(ev);
          return ev;
        }),
      },
      auditLog: { create: jest.fn(async () => ({})) },
      staffNotification: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockPrisma)),
    } as unknown as PrismaClient;

    const provider = new PaylumaSaasProvider({
      envOverride: PAYLUMA_TEST_ENV,
      dnsLookupImpl: PUBLIC_DNS,
      transport: async ({ body }) => {
        const req = JSON.parse(body || "{}") as { order_id?: string };
        return {
          status: 201,
          rawText: JSON.stringify({
            id: "ord_payluma_session_1",
            order_id: req.order_id,
            mode: "live",
            status: "pending",
            amount: 999,
            amount_payable: 999.01,
            checkout_url: "https://pay.payluma.in/ord_payluma_session_1",
            upi_link: "upi://pay?pa=gymos@okhdfcbank&am=999.01&cu=INR",
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          }),
        };
      },
    });

    const created = await createLiveYoupiSaasOrder({
      accountId,
      actorUserId: "owner-p1",
      planIdentifier: "starter-monthly",
      returnUrl: "https://gymos-roan.vercel.app/dashboard/billing",
      prismaClient: mockPrisma,
      provider,
    });

    expect(created.provider).toBe("PAYLUMA");
    expect(created.checkoutUrl).toBe("https://pay.payluma.in/ord_payluma_session_1");
    expect(created.status).toBe("PENDING");

    const nowMs = Date.now();
    const tsSec = Math.floor(nowMs / 1000);
    const webhookBody = JSON.stringify({
      id: "del_payluma_1",
      event: "payment.success",
      data: {
        order_id: "ord_payluma_session_1",
        merchant_order_id: created.id,
        status: "paid",
        amount: 999,
        amount_paid: 999.01,
        utr: "530712345678",
        verified_by: "auto",
        paid_at: new Date(nowMs).toISOString(),
      },
    });

    await expect(
      processPaylumaLiveWebhook({
        rawBody: webhookBody,
        headers: signPayluma("wrong_secret", webhookBody, tsSec, "payment.success"),
        prismaClient: mockPrisma,
        provider,
        nowMs,
      }),
    ).rejects.toMatchObject({ code: "INVALID_PAYLUMA_SIGNATURE", statusCode: 401 });

    const processed = await processPaylumaLiveWebhook({
      rawBody: webhookBody,
      headers: signPayluma(PAYLUMA_TEST_ENV.PAYLUMA_WEBHOOK_SECRET, webhookBody, tsSec, "payment.success"),
      prismaClient: mockPrisma,
      provider,
      nowMs,
    });

    expect(processed.status).toBe("VERIFIED");
    expect(processed.subscriptionActivated).toBe(true);
    expect(accountStatus).toBe("ACTIVE");

    const replay = await processPaylumaLiveWebhook({
      rawBody: webhookBody,
      headers: signPayluma(PAYLUMA_TEST_ENV.PAYLUMA_WEBHOOK_SECRET, webhookBody, tsSec, "payment.success"),
      prismaClient: mockPrisma,
      provider,
      nowMs,
    });
    expect(replay.duplicate).toBe(true);
    expect(Object.keys(subscriptions)).toHaveLength(1);
  });

  it("syncs pending Payluma SaaS orders on polling without waiting for webhook", async () => {
    const orderRow = {
      id: "ord_sync_payluma",
      accountId: "acc_sync_p",
      planId: "plan_starter",
      createdByUserId: "owner_1",
      provider: "PAYLUMA",
      isSandbox: false,
      status: "PENDING",
      settlementState: "NOT_RECONCILED",
      expectedAmountInr: 999,
      expectedAmountPaise: 99900,
      currency: "INR",
      idempotencyKey: "idem_p1",
      receivingAccountRef: "Payluma UPI",
      providerSessionId: "ord_payluma_sync_99",
      providerMethod: "UPI_PAYLUMA",
      checkoutUrl: "https://pay.payluma.in/ord_payluma_sync_99",
      utrReference: null as string | null,
      decisionReason: null as string | null,
      activatedSubscriptionId: null as string | null,
      expiresAt: new Date(Date.now() + 600_000),
      verifiedAt: null as Date | null,
      lastEventAt: null as Date | null,
      createdAt: new Date(),
      SaasPlan: {
        id: "plan_starter",
        slug: "starter-monthly",
        name: "Starter Monthly",
        billingCycleDays: 30,
        maxLocations: 1,
        maxMembers: 150,
      },
      Events: [] as Array<Record<string, unknown>>,
    };

    const mockDb = {
      $queryRaw: jest.fn(async () => [{ dbNow: new Date() }]),
      saasPaymentOrder: {
        findMany: jest.fn(async () => [{ ...orderRow }]),
        findUnique: jest.fn(async () => ({ ...orderRow })),
        updateMany: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(orderRow, data);
          return { count: 1 };
        }),
      },
      saasPaymentOrderEvent: {
        create: jest.fn(async () => ({ id: "ev_1" })),
      },
      saasSubscription: {
        findFirst: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async () => ({ id: "sub_payluma_1" })),
      },
      account: { update: jest.fn(async () => ({ id: "acc_sync_p", status: "ACTIVE" })) },
      auditLog: { create: jest.fn(async () => ({})) },
      staffNotification: { create: jest.fn(async () => ({})) },
      gym: { count: jest.fn(async () => 1) },
      member: { count: jest.fn(async () => 0) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb)),
    } as unknown as PrismaClient;

    const provider = new PaylumaSaasProvider({
      envOverride: PAYLUMA_TEST_ENV,
      dnsLookupImpl: PUBLIC_DNS,
      transport: async () => ({
        status: 200,
        rawText: JSON.stringify({
          id: "ord_payluma_sync_99",
          order_id: "ord_sync_payluma",
          status: "paid",
          amount: 999,
          amount_payable: 999.01,
          utr: "530799887766",
          paid_at: new Date().toISOString(),
        }),
      }),
    });

    const synced = await listLiveYoupiOrdersForAccount({
      accountId: "acc_sync_p",
      prismaClient: mockDb,
      provider,
    });

    expect(synced[0].status).toBe("VERIFIED");
    expect(orderRow.activatedSubscriptionId).toBe("sub_payluma_1");
  });
});
