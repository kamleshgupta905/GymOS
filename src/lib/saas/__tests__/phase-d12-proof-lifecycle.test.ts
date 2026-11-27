/**
 * End-to-end UPI Proof Lifecycle Regression Tests:
 * upload -> storage key -> payment submission (id alignment) -> payment record ->
 * Super Admin preview & Owner/Account-Admin signed URL preview.
 */
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type { Session } from "next-auth";
import type { PrivateStorageAdapter } from "@/lib/storage/types";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const ACC_A = "00000000-0000-4000-8000-000000000a01";
const ACC_B = "00000000-0000-4000-8000-000000000b01";

type PayRow = {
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
  notes: string | null;
};

const mockState = {
  session: null as Session | null,
  users: new Map<string, { id: string; isActive: boolean; isSuperAdmin: boolean; accountId: string | null }>([
    ["owner-a", { id: "owner-a", isActive: true, isSuperAdmin: false, accountId: ACC_A }],
    ["acct-admin-a", { id: "acct-admin-a", isActive: true, isSuperAdmin: false, accountId: ACC_A }],
    ["branch-mgr-a", { id: "branch-mgr-a", isActive: true, isSuperAdmin: false, accountId: ACC_A }],
    ["owner-b", { id: "owner-b", isActive: true, isSuperAdmin: false, accountId: ACC_B }],
    ["super-active", { id: "super-active", isActive: true, isSuperAdmin: true, accountId: null }],
    ["super-inactive", { id: "super-inactive", isActive: false, isSuperAdmin: true, accountId: null }],
  ]),
  memberships: [
    { userId: "owner-a", accountId: ACC_A, gymId: null, role: "OWNER" as const, isActive: true },
    { userId: "acct-admin-a", accountId: ACC_A, gymId: null, role: "ADMIN" as const, isActive: true },
    { userId: "branch-mgr-a", accountId: ACC_A, gymId: "00000000-0000-4000-8000-00000000aa01", role: "MANAGER" as const, isActive: true },
    { userId: "owner-b", accountId: ACC_B, gymId: null, role: "OWNER" as const, isActive: true },
  ],
  payments: [] as PayRow[],
  subscriptions: [
    {
      id: "sub-trial-a",
      accountId: ACC_A,
      planId: "plan-trial",
      status: "TRIAL",
      currentPeriodStart: new Date("2026-11-26T00:00:00Z"),
      currentPeriodEnd: new Date("2026-11-28T00:00:00Z"),
      SaasPlan: {
        slug: "trial-pro-48h",
        name: "Pro Trial (48 Hours)",
        maxMembers: null,
        maxLocations: 5,
      },
    },
  ] as Array<Record<string, unknown>>,
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => mockState.session),
}));

jest.mock("@/lib/prisma", () => {
  const txProxy: Record<string, unknown> = {};
  const mock = {
    $queryRaw: jest.fn(async () => [
      {
        id: ACC_A,
        status: "TRIAL",
        isDemo: false,
        trialStartedAt: new Date("2026-11-26T00:00:00Z"),
        trialExpiresAt: new Date("2026-11-28T00:00:00Z"),
        dbNow: new Date("2026-11-26T12:00:00Z"),
      },
    ]),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(txProxy)),
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        mockState.users.get(where.id) ?? null,
      ),
    },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        name: where.id,
        status: "TRIAL",
        isDemo: false,
        trialStartedAt: new Date("2026-11-26T00:00:00Z"),
        trialExpiresAt: new Date("2026-11-28T00:00:00Z"),
      })),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) =>
        mockState.memberships
          .filter((m) => m.userId === where.userId)
          .map((m) => ({ ...m, Account: { id: m.accountId, name: m.accountId } })),
      ),
      findUnique: jest.fn(
        async ({ where }: { where: { userId_accountId: { userId: string; accountId: string } } }) =>
          mockState.memberships.find(
            (m) =>
              m.userId === where.userId_accountId.userId &&
              m.accountId === where.userId_accountId.accountId,
          ) ?? null,
      ),
    },
    gym: {
      count: jest.fn(async () => 1),
    },
    member: {
      count: jest.fn(async () => 5),
    },
    saasPlan: {
      findFirst: jest.fn(async () => ({
        id: "plan-pro",
        slug: "pro-monthly",
        name: "Pro",
        priceInr: 3499,
        billingCycleDays: 30,
        maxMembers: null,
        maxLocations: 5,
        isActive: true,
      })),
    },
    saasSubscription: {
      findMany: jest.fn(async () => mockState.subscriptions),
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `sub-${mockState.subscriptions.length + 1}`,
          ...data,
          SaasPlan: {
            slug: "pro-monthly",
            name: "Pro",
            maxMembers: null,
            maxLocations: 5,
          },
        };
        mockState.subscriptions.push(row);
        return row;
      }),
      update: jest.fn(),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    saasUpiPayment: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: {
            id?: string;
            accountId?: string;
            status?: string;
            screenshotStorageKey?: string;
            OR?: Array<{ screenshotStorageKey?: string; id?: string }>;
          };
        }) => {
          return (
            mockState.payments.find((p) => {
              if (where.id && p.id !== where.id) return false;
              if (where.accountId && p.accountId !== where.accountId) return false;
              if (where.status && p.status !== where.status) return false;
              if (where.screenshotStorageKey && p.screenshotStorageKey !== where.screenshotStorageKey) {
                return false;
              }
              if (where.OR) {
                const ok = where.OR.some(
                  (clause) =>
                    (clause.id && p.id === clause.id) ||
                    (clause.screenshotStorageKey && p.screenshotStorageKey === clause.screenshotStorageKey),
                );
                if (!ok) return false;
              }
              return true;
            }) ?? null
          );
        },
      ),
      create: jest.fn(async ({ data }: { data: Partial<PayRow> }) => {
        const rec: PayRow = {
          id: data.id ?? `pay-cuid-${mockState.payments.length + 1}`,
          accountId: data.accountId!,
          planId: data.planId!,
          subscriptionId: data.subscriptionId ?? null,
          submittedByUserId: data.submittedByUserId ?? null,
          amountInr: Number(data.amountInr),
          upiVpa: data.upiVpa!,
          utrNumber: data.utrNumber!,
          payerName: data.payerName ?? null,
          screenshotStorageKey: data.screenshotStorageKey ?? null,
          status: (data.status as PayRow["status"]) ?? "PENDING",
          submittedAt: new Date("2026-11-26T12:00:00Z"),
          notes: data.notes ?? null,
        };
        mockState.payments.push(rec);
        return rec;
      }),
    },
    auditLog: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
    staffNotification: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
  };
  Object.assign(txProxy, mock);
  return { prisma: mock };
});

import { prisma } from "@/lib/prisma";
import { parseTenantStorageKey } from "@/lib/storage/object-keys";
import { uploadSaasUpiProofService, submitSaasUpiPayment } from "@/lib/saas/upi-payments";
import { createSignedStorageUrlHandler } from "@/domains/tenancy/handlers/storage-signed-url";
import { signProofUrlForSuperAdmin } from "@/domains/platform/super-admin/service";
import { platformPaymentsGetHandler } from "@/domains/platform/super-admin/handlers";
import { StorageError } from "@/lib/storage/types";

function makeStorage(): {
  adapter: PrivateStorageAdapter;
  objects: Map<string, Buffer>;
} {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    adapter: {
      providerName: "test-private",
      uploadPrivateObject: jest.fn(async ({ key, body, contentType }) => {
        objects.set(key, body);
        return { bucket: "gymos-private", key, contentType, sizeBytes: body.byteLength };
      }),
      createSignedReadUrl: jest.fn(async ({ key, expiresInSeconds = 120 }) => ({
        key,
        url: `https://signed.example/${key}?exp=${expiresInSeconds}`,
        expiresInSeconds,
        expiresAt: "2099-01-01T00:00:00.000Z",
      })),
      deletePrivateObject: jest.fn(async ({ key }) => {
        objects.delete(key);
      }),
      privateObjectExists: jest.fn(async (key: string) => objects.has(key)),
    },
  };
}

describe("UPI proof lifecycle & signed-URL entity alignment", () => {
  const upiCfg = { configured: true as const, vpa: "gymos@test", payeeName: "GymOS" };

  beforeEach(() => {
    mockState.payments = [];
    mockState.subscriptions = [
      {
        id: "sub-trial-a",
        accountId: ACC_A,
        planId: "plan-trial",
        status: "TRIAL",
        currentPeriodStart: new Date("2026-11-26T00:00:00Z"),
        currentPeriodEnd: new Date("2026-11-28T00:00:00Z"),
        SaasPlan: {
          slug: "trial-pro-48h",
          name: "Pro Trial (48 Hours)",
          maxMembers: null,
          maxLocations: 5,
        },
      },
    ];
  });

  it("aligns uploaded proof entityId with created SaasUpiPayment.id and supports Owner, Account-Admin & Super Admin preview", async () => {
    const store = makeStorage();

    // 1. Upload proof as Account A Owner
    mockState.session = {
      user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const form = new FormData();
    form.append("file", new File([VALID_PNG], "receipt.png", { type: "image/png" }));
    const uploadRes = await uploadSaasUpiProofService({
      request: new NextRequest("https://app.gymos.in/api/saas/payments/proof", {
        method: "POST",
        body: form,
      }),
      adapter: store.adapter,
    });
    expect(uploadRes.status).toBe(201);
    const { screenshotStorageKey } = await uploadRes.json();
    const parsed = parseTenantStorageKey(screenshotStorageKey);
    expect(parsed.kind).toBe("saas_upi_proof");
    if (parsed.kind !== "saas_upi_proof") {
      throw new Error("Expected saas_upi_proof key");
    }

    // 2. Submit payment -> SaasUpiPayment.id must equal parsed.entityId
    const payment = await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "UTR202611270001",
      screenshotStorageKey,
      prismaClient: prisma as unknown as PrismaClient,
      upiConfigOverride: upiCfg,
      storageAdapter: store.adapter,
    });
    expect(payment.id).toBe(parsed.entityId);

    // 3. Owner & Account-wide ADMIN can obtain signed preview URL via /api/storage/signed-url
    const ownerPreview = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(ownerPreview.status).toBe(200);
    expect((await ownerPreview.json()).url).toContain(screenshotStorageKey);

    mockState.session = {
      user: { id: "acct-admin-a", role: "SUB_ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const adminPreview = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(adminPreview.status).toBe(200);

    // 4. Super Admin preview via signProofUrlForSuperAdmin verifies DB + storage object
    const superSigned = await signProofUrlForSuperAdmin(
      screenshotStorageKey,
      prisma as unknown as PrismaClient,
      store.adapter,
    );
    expect(superSigned.url).toContain(screenshotStorageKey);
  });

  it("denies wrong account, unauthorized users, unattached/wrong payment, missing object, and reused proof", async () => {
    const store = makeStorage();

    // Upload + submit for Account A
    mockState.session = {
      user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const form = new FormData();
    form.append("file", new File([VALID_PNG], "receipt.png", { type: "image/png" }));
    const uploadRes = await uploadSaasUpiProofService({
      request: new NextRequest("https://app.gymos.in/api/saas/payments/proof", {
        method: "POST",
        body: form,
      }),
      adapter: store.adapter,
    });
    const { screenshotStorageKey } = await uploadRes.json();

    await submitSaasUpiPayment({
      accountId: ACC_A,
      actorUserId: "owner-a",
      planIdentifier: "pro-monthly",
      utrNumber: "UTR202611270002",
      screenshotStorageKey,
      prismaClient: prisma as unknown as PrismaClient,
      upiConfigOverride: upiCfg,
      storageAdapter: store.adapter,
    });

    // Wrong account denied on /api/storage/signed-url
    mockState.session = {
      user: { id: "owner-b", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const wrongAccountRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(wrongAccountRes.status).toBe(403);

    // Unauthorized branch manager denied on /api/storage/signed-url, and non-super-admin denied on platform endpoint
    mockState.session = {
      user: { id: "branch-mgr-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const mgrRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(mgrRes.status).toBe(403);

    const nonSaPlatformRes = await platformPaymentsGetHandler(
      new NextRequest(
        `https://app.gymos.in/api/platform/payments?proofKey=${encodeURIComponent(screenshotStorageKey)}`,
      ),
    );
    expect(nonSaPlatformRes.status).toBe(403);

    // Unauthenticated denied
    mockState.session = null;
    const unauthRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(unauthRes.status).toBe(401);

    // Reused proof rejected
    mockState.payments[0].status = "VERIFIED";
    await expect(
      submitSaasUpiPayment({
        accountId: ACC_A,
        actorUserId: "owner-a",
        planIdentifier: "pro-monthly",
        utrNumber: "UTR202611270003",
        screenshotStorageKey,
        prismaClient: prisma as unknown as PrismaClient,
        upiConfigOverride: upiCfg,
        storageAdapter: store.adapter,
      }),
    ).rejects.toMatchObject({ code: "PROOF_ALREADY_USED", statusCode: 409 });

    // Wrong / unattached payment key rejected (never signs arbitrary storage key)
    const bogusKey = `accounts/${ACC_A}/saas-upi/99999999-9999-4999-8999-999999999999/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
    store.objects.set(bogusKey, VALID_PNG);
    mockState.session = {
      user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      expires: "2099-01-01",
    } as Session;
    const wrongPaymentRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: bogusKey }),
      }),
      store.adapter,
    );
    expect(wrongPaymentRes.status).toBe(404);

    await expect(
      signProofUrlForSuperAdmin(
        bogusKey,
        prisma as unknown as PrismaClient,
        store.adapter,
      ),
    ).rejects.toBeInstanceOf(StorageError);

    // Missing object in storage rejected even if DB record points to key
    store.objects.delete(screenshotStorageKey);
    const missingObjRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: screenshotStorageKey }),
      }),
      store.adapter,
    );
    expect(missingObjRes.status).toBe(404);

    await expect(
      signProofUrlForSuperAdmin(
        screenshotStorageKey,
        prisma as unknown as PrismaClient,
        store.adapter,
      ),
    ).rejects.toMatchObject({ code: "STORAGE_NOT_FOUND", statusCode: 404 });
  });
});
