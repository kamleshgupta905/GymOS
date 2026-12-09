import crypto from "node:crypto";

jest.mock("@/lib/services/membership.service", () => ({
  createOrExtendMembership: jest.fn(async () => ({
    membership: { id: "memship_1", endDate: new Date("2027-01-27T00:00:00.000Z") },
    wasExtended: true,
    newEndDate: new Date("2027-01-27T00:00:00.000Z"),
  })),
}));

jest.mock("@/lib/demo/workspace-sample-data", () => ({
  clearWorkspaceSampleDataIfActive: jest.fn(async () => {}),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {},
}));

jest.mock("@/lib/saas/payment-orders", () => ({
  processYoupiPgLiveWebhook: jest.fn(async () => null),
  processPaylumaLiveWebhook: jest.fn(async () => null),
}));

import { prisma } from "@/lib/prisma";
import { createOrExtendMembership } from "@/lib/services/membership.service";
import {
  createYoupiPaymentOrder,
  getYoupiTransactionStatus,
  verifyYoupiWebhookHmac,
  processYoupiMemberWebhook,
  settleYoupiTransaction,
} from "@/lib/payments/youpi-transactions";

const mockCreateOrExtendMembership = createOrExtendMembership as jest.Mock;
const txStore: Record<string, Record<string, unknown>> = {};
const createdPayments: Array<Record<string, unknown>> = [];

const mockPrismaClient: Record<string, unknown> = {
  paymentTransaction: {
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.utrNumber && where.NOT && typeof where.NOT === "object") {
        const excludeId = (where.NOT as { id?: string }).id;
        return (
          Object.values(txStore).find(
            (r) => r.utrNumber === where.utrNumber && r.id !== excludeId,
          ) ?? null
        );
      }
      if (where.orderId) {
        return txStore[String(where.orderId)] ?? null;
      }
      return null;
    }),
    findUnique: jest.fn(async ({ where }: { where: { orderId?: string; id?: string } }) => {
      if (where.orderId) return txStore[where.orderId] ?? null;
      if (where.id) return Object.values(txStore).find((r) => r.id === where.id) ?? null;
      return null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
      const found = Object.values(txStore).find((r) => r.id === where.id);
      if (!found) throw new Error("Not found");
      return found;
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = Object.values(txStore).find((r) => r.id === where.id);
      if (!row) throw new Error("Not found");
      Object.assign(row, data, { updatedAt: new Date() });
      return row;
    }),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; appliedPaymentId?: null; status?: string };
        data: Record<string, unknown>;
      }) => {
        const row = Object.values(txStore).find((r) => r.id === where.id);
        if (!row) return { count: 0 };
        if (where.appliedPaymentId === null && row.appliedPaymentId != null) return { count: 0 };
        if (where.status && row.status !== where.status) return { count: 0 };
        Object.assign(row, data, { updatedAt: new Date() });
        return { count: 1 };
      },
    ),
  },
  payment: {
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const rec = { id: `pay_${createdPayments.length + 1}`, ...data };
      createdPayments.push(rec);
      return rec;
    }),
  },
  gym: {
    findUnique: jest.fn(async () => ({ accountId: "acc_1" })),
  },
  member: {
    findFirst: jest.fn(async () => ({ id: "mem_1", name: "Amit Kumar", phone: "9876543210" })),
  },
  plan: {
    findFirst: jest.fn(async () => ({ id: "plan_1", name: "Monthly Gym", durationDays: 30, price: 799 })),
  },
  accountMembership: {
    findFirst: jest.fn(async () => ({ userId: "admin_1" })),
  },
  $transaction: jest.fn(
    async (cb: (tx: typeof mockPrismaClient) => Promise<unknown>): Promise<unknown> =>
      cb(mockPrismaClient),
  ),
};

Object.assign(prisma as unknown as Record<string, unknown>, mockPrismaClient);

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function seedOrder(orderId: string, overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-11-28T02:00:00.000Z");
  txStore[orderId] = {
    id: `tx_${orderId}`,
    gymId: "00000000-0000-4000-8000-000000000001",
    orderId,
    memberId: "mem_1",
    planId: "plan_1",
    amount: 799,
    status: "PENDING",
    utrNumber: null,
    youpiPaymentId: "pay_youpi_1",
    checkoutUrl: "https://13-54-6-1.sslip.io/checkout/pay_youpi_1",
    customerName: "Amit Kumar",
    customerPhone: "9876543210",
    createdByUserId: "admin_1",
    verifiedByUserId: null,
    verifiedAt: null,
    appliedPaymentId: null,
    createdAt: now,
    updatedAt: now,
    Member: {
      id: "mem_1",
      name: "Amit Kumar",
      phone: "9876543210",
      nextRenewalDate: new Date("2027-01-27T00:00:00.000Z"),
      status: "ACTIVE",
    },
    Plan: { id: "plan_1", name: "Monthly Gym", durationDays: 30, price: 799 },
    ...overrides,
  };
}

describe("YouPI-PG member PaymentTransaction & webhook idempotency", () => {
  beforeEach(() => {
    for (const key of Object.keys(txStore)) delete txStore[key];
    createdPayments.length = 0;
    jest.clearAllMocks();
    process.env.YOUPI_WEBHOOK_SECRET = TEST_SECRET;
  });

  it("rejects invalid HMAC-SHA256 webhook signature with 401", async () => {
    seedOrder("gym_ord_invalid");
    const rawBody = JSON.stringify({ event: "SUCCESS", orderId: "gym_ord_invalid", utr: "UTR99887766" });
    const headers = new Headers({
      "x-gateway-signature": "sha256=deadbeef",
    });

    expect(verifyYoupiWebhookHmac(rawBody, headers, TEST_SECRET)).toBe(false);
    const res = await processYoupiMemberWebhook(rawBody, headers);
    expect(res.statusCode).toBe(401);
    expect(createdPayments).toHaveLength(0);
    expect(mockCreateOrExtendMembership).not.toHaveBeenCalled();
  });

  it("activates membership once on OBSERVED_SUCCESS webhook and is strictly idempotent on replays", async () => {
    seedOrder("gym_ord_ok");
    const rawBody = JSON.stringify({
      event: "SUCCESS",
      orderId: "gym_ord_ok",
      utr: "431298765432",
      amount: "799.00",
    });
    const ts = "1795830000000";
    const sigV2 = crypto
      .createHmac("sha256", TEST_SECRET)
      .update(`${ts}.${rawBody}`, "utf8")
      .digest("hex");

    const headers = new Headers({
      "x-gateway-event": "SUCCESS",
      "x-gateway-timestamp": ts,
      "x-gateway-signature-v2": `sha256=${sigV2}`,
    });

    const first = await processYoupiMemberWebhook(rawBody, headers);
    expect(first.statusCode).toBe(200);
    expect(txStore["gym_ord_ok"].status).toBe("OBSERVED_SUCCESS");
    expect(txStore["gym_ord_ok"].utrNumber).toBe("431298765432");
    expect(createdPayments).toHaveLength(1);
    expect(mockCreateOrExtendMembership).toHaveBeenCalledTimes(1);

    // Replay same webhook -> must NOT create a second payment or extend membership twice
    const replay = await processYoupiMemberWebhook(rawBody, headers);
    expect(replay.statusCode).toBe(200);
    expect((replay.body as { alreadySettled?: boolean }).alreadySettled).toBe(true);
    expect(createdPayments).toHaveLength(1);
    expect(mockCreateOrExtendMembership).toHaveBeenCalledTimes(1);
  });

  it("blocks duplicate UTR reuse across different orders with 409 conflict", async () => {
    seedOrder("gym_ord_1", { utrNumber: "UTRSHARED99", status: "OBSERVED_SUCCESS", appliedPaymentId: "pay_existing" });
    seedOrder("gym_ord_2");

    await expect(
      settleYoupiTransaction({
        orderId: "gym_ord_2",
        targetStatus: "VERIFIED",
        utrNumber: "UTRSHARED99",
        actorUserId: "admin_1",
      }),
    ).rejects.toMatchObject({ code: "DUPLICATE_UTR", statusCode: 409 });

    expect(mockCreateOrExtendMembership).not.toHaveBeenCalled();
  });

  it("supports admin manual UTR verify fallback to VERIFIED status", async () => {
    seedOrder("gym_ord_manual");

    const res = await settleYoupiTransaction({
      orderId: "gym_ord_manual",
      targetStatus: "VERIFIED",
      utrNumber: "UTRMANUAL7788",
      actorUserId: "admin_1",
    });

    expect(res.alreadySettled).toBe(false);
    expect(res.transaction.status).toBe("VERIFIED");
    expect(res.transaction.utrNumber).toBe("UTRMANUAL7788");
    expect(mockCreateOrExtendMembership).toHaveBeenCalledTimes(1);
  });

  it("maps gateway OBSERVERS_UNHEALTHY 503 and network errors cleanly instead of crashing", async () => {
    const prevBase = process.env.YOUPI_BASE_URL;
    const prevKey = process.env.YOUPI_MERCHANT_API_KEY;
    const prevFetch = global.fetch;
    process.env.YOUPI_BASE_URL = "https://13-54-6-1.sslip.io";
    process.env.YOUPI_MERCHANT_API_KEY = "live_test_key_123456";

    try {
      global.fetch = jest.fn(async () =>
        new Response(
          JSON.stringify({ code: "OBSERVERS_UNHEALTHY", error: "SMS offline" }),
          { status: 503 },
        ),
      ) as typeof fetch;

      await expect(
        createYoupiPaymentOrder({
          gymId: "00000000-0000-4000-8000-000000000001",
          actorUserId: "admin_1",
          memberId: "mem_1",
          planId: "plan_1",
        }),
      ).rejects.toMatchObject({
        code: "PAYMENT_VERIFICATION_OFFLINE",
        statusCode: 503,
      });

      global.fetch = jest.fn(async () => {
        throw new Error("network timeout");
      }) as typeof fetch;

      await expect(
        createYoupiPaymentOrder({
          gymId: "00000000-0000-4000-8000-000000000001",
          actorUserId: "admin_1",
          memberId: "mem_1",
          planId: "plan_1",
        }),
      ).rejects.toMatchObject({
        code: "YOUPI_UNREACHABLE",
        statusCode: 502,
      });
    } finally {
      global.fetch = prevFetch;
      process.env.YOUPI_BASE_URL = prevBase;
      process.env.YOUPI_MERCHANT_API_KEY = prevKey;
    }
  });

  it("syncs pending member transaction status from YouPI-PG and verifies live webhook secret fallback", async () => {
    seedOrder("gym_ord_sync", { youpiPaymentId: "yp_mem_sync_1" });
    const liveSecret = "live_secret_fallback_99887766554433221100";
    process.env.YOUPI_PG_LIVE_WEBHOOK_SECRET = liveSecret;
    process.env.YOUPI_BASE_URL = "https://13-54-6-1.sslip.io";
    process.env.YOUPI_MERCHANT_API_KEY = "live_test_key_123456";

    const rawBody = JSON.stringify({ event: "OBSERVED_SUCCESS", orderId: "gym_ord_sync" });
    const ts = "1795830001000";
    const sigV2 = crypto
      .createHmac("sha256", liveSecret)
      .update(`${ts}.${rawBody}`, "utf8")
      .digest("hex");
    expect(
      verifyYoupiWebhookHmac(
        rawBody,
        new Headers({
          "x-gateway-timestamp": ts,
          "x-gateway-signature-v2": `sha256=${sigV2}`,
        }),
      ),
    ).toBe(true);

    const prevFetch = global.fetch;
    global.fetch = jest.fn(async () =>
      new Response(
        JSON.stringify({
          paymentId: "yp_mem_sync_1",
          orderId: "gym_ord_sync",
          amountPaise: 79900,
          currency: "INR",
          status: "OBSERVED_SUCCESS",
          method: "UPI",
          utr: "431900112233",
        }),
        { status: 200 },
      ),
    ) as typeof fetch;

    try {
      const synced = await getYoupiTransactionStatus({
        gymId: "00000000-0000-4000-8000-000000000001",
        orderId: "gym_ord_sync",
      });
      expect(synced.status).toBe("OBSERVED_SUCCESS");
      expect(synced.utrNumber).toBe("431900112233");
      expect(mockCreateOrExtendMembership).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = prevFetch;
      delete process.env.YOUPI_PG_LIVE_WEBHOOK_SECRET;
      delete process.env.YOUPI_BASE_URL;
      delete process.env.YOUPI_MERCHANT_API_KEY;
    }
  });
});
