import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

import { assertYoupiPgLiveConfig } from "@/lib/saas/youpi-pg/config";
import {
  invokePinnedDnsLookup,
  YoupiPgLiveProvider,
} from "@/lib/saas/youpi-pg/provider";
import {
  createLiveYoupiSaasOrder,
  listLiveYoupiOrdersForAccount,
  processYoupiPgLiveWebhook,
} from "@/lib/saas/payment-orders";

const VALID_LIVE_ENV = {
  YOUPI_PG_LIVE_ENABLED: "true",
  YOUPI_PG_LIVE_BASE_URL: "https://pay.example.com",
  YOUPI_PG_LIVE_ALLOWED_HOSTS: "pay.example.com",
  YOUPI_PG_LIVE_MERCHANT_ID: "merch_live_001",
  YOUPI_PG_LIVE_API_KEY: "live_api_key_9f8e7d6c5b4a3210",
  YOUPI_PG_LIVE_WEBHOOK_SECRET:
    "live_webhook_secret_0123456789abcdef0123456789abcdef",
  SAAS_UPI_VPA: "9315515700@kotakbank",
};

function signV2(
  secret: string,
  rawBody: string,
  timestampMs: number,
  deliveryId: string,
  event: string,
) {
  const v2 = crypto
    .createHmac("sha256", secret)
    .update(`${timestampMs}.${rawBody}`, "utf8")
    .digest("hex");
  return {
    "x-gateway-signature-v2": `sha256=${v2}`,
    "x-gateway-timestamp": String(timestampMs),
    "x-gateway-delivery-id": deliveryId,
    "x-gateway-event": event,
  };
}

describe("YouPI-PG Live instant checkout & webhook auto-activation", () => {
  it("validates live SSRF and distinct-secret invariants cleanly", () => {
    expect(() =>
      assertYoupiPgLiveConfig({ ...VALID_LIVE_ENV, YOUPI_PG_LIVE_ENABLED: "false" }),
    ).toThrow(/YOUPI_PG_LIVE_ENABLED/);

    expect(() =>
      assertYoupiPgLiveConfig({
        ...VALID_LIVE_ENV,
        YOUPI_PG_LIVE_BASE_URL: "https://127.0.0.1",
        YOUPI_PG_LIVE_ALLOWED_HOSTS: "127.0.0.1",
      }),
    ).toThrow(/internal|loopback|disallow/i);

    const cfg = assertYoupiPgLiveConfig(VALID_LIVE_ENV);
    expect(cfg.liveEnabled).toBe(true);
    expect(cfg.baseUrl).toBe("https://pay.example.com");
    expect(cfg.receivingAccountRef).toBe("9315515700@kotakbank");
  });

  it("creates live order and auto-activates subscription on OBSERVED_SUCCESS without manual UTR or screenshot", async () => {
    const accountId = "00000000-0000-4000-8000-000000000e01";
    const orders: Record<string, Record<string, unknown>> = {};
    const events: Array<Record<string, unknown>> = [];
    const subscriptions: Record<string, Record<string, unknown>> = {};
    const auditLogs: Array<Record<string, unknown>> = [];
    const notifications: Array<Record<string, unknown>> = [];
    let accountStatus = "TRIAL";

    const mockPrisma = {
      account: {
        findUnique: jest.fn(async () => ({
          id: accountId,
          status: accountStatus,
          isDemo: false,
          trialStartedAt: new Date("2026-11-26T00:00:00.000Z"),
          trialExpiresAt: new Date("2026-11-28T00:00:00.000Z"),
        })),
        update: jest.fn(async ({ data }: { data: { status: string } }) => {
          accountStatus = data.status;
          return { id: accountId, status: accountStatus };
        }),
      },
      accountMembership: {
        findFirst: jest.fn(async () => ({
          accountId,
          userId: "owner-1",
          role: "OWNER",
          isActive: true,
        })),
        findUnique: jest.fn(async () => ({
          accountId,
          userId: "owner-1",
          role: "OWNER",
          isActive: true,
        })),
      },
      user: {
        findUnique: jest.fn(async () => ({
          id: "owner-1",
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
          const id = "ord_live_1";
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
      auditLog: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          auditLogs.push(data);
          return data;
        }),
      },
      staffNotification: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          notifications.push(data);
          return data;
        }),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockPrisma)),
    } as unknown as PrismaClient;

    const provider = new YoupiPgLiveProvider({
      envOverride: VALID_LIVE_ENV,
      dnsLookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      transport: async ({ body }) => {
        const reqJson = JSON.parse(body);
        return {
          status: 201,
          rawText: JSON.stringify({
            paymentId: "yp_live_session_1",
            orderId: reqJson.orderId,
            merchantId: VALID_LIVE_ENV.YOUPI_PG_LIVE_MERCHANT_ID,
            amountPaise: 99900,
            currency: "INR",
            status: "PENDING",
            checkoutUrl: "https://pay.example.com/checkout/yp_live_session_1",
          }),
        };
      },
    });

    const created = await createLiveYoupiSaasOrder({
      accountId,
      actorUserId: "owner-1",
      planIdentifier: "starter-monthly",
      prismaClient: mockPrisma,
      provider,
    });

    expect(created.isSandbox).toBe(false);
    expect(created.status).toBe("PENDING");
    expect(created.checkoutUrl).toBe("https://pay.example.com/checkout/yp_live_session_1");

    const nowMs = Date.now();
    const webhookBody = JSON.stringify({
      event: "OBSERVED_SUCCESS",
      settlementState: "NOT_RECONCILED",
      deliveryId: "del_live_001",
      timestamp: nowMs,
      merchantId: VALID_LIVE_ENV.YOUPI_PG_LIVE_MERCHANT_ID,
      paymentId: "yp_live_session_1",
      orderId: created.id,
      amount: "999.00",
      amountPaise: 99900,
      currency: "INR",
      method: "UPI",
      utr: "431987654321",
    });

    const processed = await processYoupiPgLiveWebhook({
      rawBody: webhookBody,
      headers: signV2(
        VALID_LIVE_ENV.YOUPI_PG_LIVE_WEBHOOK_SECRET,
        webhookBody,
        nowMs,
        "del_live_001",
        "OBSERVED_SUCCESS",
      ),
      prismaClient: mockPrisma,
      provider,
      nowMs,
    });

    expect(processed.status).toBe("VERIFIED");
    expect(processed.subscriptionActivated).toBe(true);
    expect(processed.subscriptionId).toBe("sub_1");
    expect(accountStatus).toBe("ACTIVE");
    expect(auditLogs).toHaveLength(1);

    // Follow-up RECONCILED webhook upgrades settlementState idempotently without duplicate activation
    const reconciledBody = JSON.stringify({
      event: "RECONCILED",
      settlementState: "RECONCILED",
      deliveryId: "del_live_002",
      timestamp: nowMs + 1000,
      merchantId: VALID_LIVE_ENV.YOUPI_PG_LIVE_MERCHANT_ID,
      paymentId: "yp_live_session_1",
      orderId: created.id,
      amount: "999.00",
      amountPaise: 99900,
      currency: "INR",
      method: "UPI",
      utr: "431987654321",
    });

    const reconciled = await processYoupiPgLiveWebhook({
      rawBody: reconciledBody,
      headers: signV2(
        VALID_LIVE_ENV.YOUPI_PG_LIVE_WEBHOOK_SECRET,
        reconciledBody,
        nowMs + 1000,
        "del_live_002",
        "RECONCILED",
      ),
      prismaClient: mockPrisma,
      provider,
      nowMs: nowMs + 1000,
    });

    expect(reconciled.status).toBe("VERIFIED");
    expect(reconciled.subscriptionActivated).toBe(false);
    expect(Object.keys(subscriptions)).toHaveLength(1);
    expect(orders[created.id].settlementState).toBe("RECONCILED");
  });

  it("accepts live YouPI-PG create-payment payload containing queuePosition and stringified amountPaise", async () => {
    const provider = new YoupiPgLiveProvider({
      envOverride: VALID_LIVE_ENV,
      dnsLookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      transport: async ({ body }) => {
        const reqJson = JSON.parse(body);
        return {
          status: 201,
          rawText: JSON.stringify({
            paymentId: "yp_live_queue_1",
            orderId: reqJson.orderId,
            merchantId: VALID_LIVE_ENV.YOUPI_PG_LIVE_MERCHANT_ID,
            amountPaise: "100",
            currency: "INR",
            status: "PENDING",
            queuePosition: 0,
            checkoutUrl: "https://pay.example.com/checkout/yp_live_queue_1",
          }),
        };
      },
    });

    const session = await provider.createLiveOrder({
      orderId: "ord_48h_queue_test",
      accountId: "acc_test",
      planSlug: "trial-pass-48h",
      planName: "48-Hour Trial Pass",
      amountInr: 1,
      amountPaise: 100,
      currency: "INR",
      idempotencyKey: "idem_48h_queue_test",
    });

    expect(session.providerSessionId).toBe("yp_live_queue_1");
    expect(session.checkoutUrl).toBe("https://pay.example.com/checkout/yp_live_queue_1");
    expect(session.status).toBe("PENDING");
  });

  it("handles both Node.js lookup options.all=true and single-address callbacks", () => {
    const pinned = { address: "13.54.6.1", family: 4 as const };

    const allCb = jest.fn();
    invokePinnedDnsLookup(pinned, { all: true, family: 0 }, allCb);
    expect(allCb).toHaveBeenCalledWith(null, [{ address: "13.54.6.1", family: 4 }]);

    const singleCb = jest.fn();
    invokePinnedDnsLookup(pinned, { family: 4 }, singleCb);
    expect(singleCb).toHaveBeenCalledWith(null, "13.54.6.1", 4);
  });

  it("verifies live webhook when amountPaise is a string and syncs PENDING order on status lookup", async () => {
    const provider = new YoupiPgLiveProvider({
      envOverride: VALID_LIVE_ENV,
      dnsLookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      transport: async () => ({ status: 200, rawText: "{}" }),
    });

    const nowMs = Date.now();
    const body = JSON.stringify({
      event: "OBSERVED_SUCCESS",
      settlementState: "NOT_RECONCILED",
      deliveryId: "del_str_paise_1",
      timestamp: nowMs,
      merchantId: VALID_LIVE_ENV.YOUPI_PG_LIVE_MERCHANT_ID,
      paymentId: "yp_str_1",
      orderId: "ord_str_1",
      amount: "1.00",
      amountPaise: "100",
      currency: "INR",
      method: "UPI",
      utr: null,
    });

    const parsedWebhook = await provider.verifyAndParseWebhook({
      rawBody: body,
      headers: signV2(
        VALID_LIVE_ENV.YOUPI_PG_LIVE_WEBHOOK_SECRET,
        body,
        nowMs,
        "del_str_paise_1",
        "OBSERVED_SUCCESS",
      ),
      nowMs,
    });
    expect(parsedWebhook.amountPaise).toBe(100);
    expect(parsedWebhook.normalizedEvent).toBe("OBSERVED_SUCCESS");

    const orderState = {
      id: "ord_1rs_sync",
      accountId: "acc_sync",
      planId: "plan_48h",
      createdByUserId: "owner_1",
      provider: "YOUPI_PG" as const,
      isSandbox: false,
      status: "PENDING",
      settlementState: "NOT_RECONCILED",
      expectedAmountInr: 1,
      expectedAmountPaise: 100,
      currency: "INR",
      idempotencyKey: "idem_sync_1",
      receivingAccountRef: "9315515700@kotakbank",
      providerSessionId: "sess_1rs_live",
      providerMethod: "UPI",
      checkoutUrl: "https://pay.example.com/checkout/sess_1rs_live",
      utrReference: null as string | null,
      decisionReason: null as string | null,
      activatedSubscriptionId: null as string | null,
      expiresAt: new Date(Date.now() + 600_000),
      verifiedAt: null as Date | null,
      lastEventAt: null as Date | null,
      createdAt: new Date(),
      SaasPlan: {
        id: "plan_48h",
        slug: "trial-pass-48h",
        name: "48-Hour Trial Pass",
        billingCycleDays: 2,
        maxLocations: 5,
        maxMembers: null,
      },
      Events: [] as Array<Record<string, unknown>>,
    };
    const mockDb = {
      $queryRaw: jest.fn(async () => [{ dbNow: new Date() }]),
      saasPaymentOrder: {
        findMany: jest.fn(async () => [{ ...orderState }]),
        findUnique: jest.fn(async () => ({ ...orderState })),
        updateMany: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(orderState, data);
          return { count: 1 };
        }),
      },
      saasPaymentOrderEvent: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const ev = { id: "ev_sync_1", createdAt: new Date(), ...data };
          orderState.Events.unshift(ev);
          return ev;
        }),
      },
      saasSubscription: {
        findFirst: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async () => ({ id: "sub_48h_activated" })),
      },
      account: { update: jest.fn(async () => ({ id: "acc_sync", status: "ACTIVE" })) },
      auditLog: { create: jest.fn(async () => ({})) },
      staffNotification: { create: jest.fn(async () => ({})) },
      gym: { count: jest.fn(async () => 1) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb)),
    } as unknown as PrismaClient;

    jest.spyOn(provider, "fetchLiveOrderStatus").mockResolvedValue({
      paymentId: "sess_1rs_live",
      orderId: "ord_1rs_sync",
      amountPaise: 100,
      currency: "INR",
      normalizedEvent: "OBSERVED_SUCCESS",
      rawStatus: "OBSERVED_SUCCESS",
      settlementClaim: "NOT_RECONCILED",
      method: "UPI",
      utrReference: null,
      completedAt: new Date(),
    });

    const orders = await listLiveYoupiOrdersForAccount({
      accountId: "acc_sync",
      prismaClient: mockDb,
      provider,
    });

    expect(orders[0].status).toBe("VERIFIED");
    expect(orderState.activatedSubscriptionId).toBe("sub_48h_activated");
  });
});
