import { NextRequest } from "next/server";

type MockUser = {
  id: string;
  isActive: boolean;
  role: "ADMIN" | "SUB_ADMIN" | "STAFF" | "MEMBER";
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  accountId: string | null;
};

type MockMembership = {
  userId: string;
  accountId: string;
  gymId: string | null;
  role: "OWNER" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TRAINER" | "STAFF" | "MEMBER";
  isActive: boolean;
};

type MockGym = {
  id: string;
  accountId: string;
  name: string;
  slug: string;
  publicBookSlug: string;
  address: string | null;
  phone: string | null;
};

const state = {
  currentUserId: "usr-owner",
  accountStatus: "ACTIVE" as "TRIAL" | "ACTIVE" | "SUSPENDED",
  trialExpired: false,
  maxLocations: 5 as number | null,
  users: new Map<string, MockUser>(),
  memberships: [] as MockMembership[],
  gyms: [] as MockGym[],
  auditLogs: [] as Array<Record<string, unknown>>,
};

function resetHarness() {
  state.currentUserId = "usr-owner";
  state.accountStatus = "ACTIVE";
  state.trialExpired = false;
  state.maxLocations = 5;
  state.users = new Map([
    [
      "usr-owner",
      {
        id: "usr-owner",
        isActive: true,
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        accountId: "acc-a",
      },
    ],
    [
      "usr-admin",
      {
        id: "usr-admin",
        isActive: true,
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        accountId: "acc-a",
      },
    ],
    [
      "usr-manager",
      {
        id: "usr-manager",
        isActive: true,
        role: "SUB_ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        accountId: "acc-a",
      },
    ],
    [
      "usr-branch-admin",
      {
        id: "usr-branch-admin",
        isActive: true,
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        accountId: "acc-a",
      },
    ],
    [
      "usr-foreign",
      {
        id: "usr-foreign",
        isActive: true,
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        accountId: "acc-b",
      },
    ],
    [
      "usr-superadmin",
      {
        id: "usr-superadmin",
        isActive: true,
        role: "ADMIN",
        isSuperAdmin: true,
        mustChangePassword: false,
        accountId: null,
      },
    ],
  ]);
  state.memberships = [
    { userId: "usr-owner", accountId: "acc-a", gymId: null, role: "OWNER", isActive: true },
    { userId: "usr-admin", accountId: "acc-a", gymId: null, role: "ADMIN", isActive: true },
    { userId: "usr-manager", accountId: "acc-a", gymId: null, role: "MANAGER", isActive: true },
    { userId: "usr-branch-admin", accountId: "acc-a", gymId: "gym-a1", role: "ADMIN", isActive: true },
    { userId: "usr-foreign", accountId: "acc-b", gymId: null, role: "OWNER", isActive: true },
  ];
  state.gyms = [
    {
      id: "gym-a1",
      accountId: "acc-a",
      name: "Main HQ",
      slug: "main-hq",
      publicBookSlug: "main-hq",
      address: "MG Road",
      phone: "9999999999",
    },
  ];
  state.auditLogs = [];
}

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => {
    const u = state.users.get(state.currentUserId);
    if (!u) return null;
    return {
      user: {
        id: u.id,
        role: u.role,
        isSuperAdmin: u.isSuperAdmin,
        mustChangePassword: u.mustChangePassword,
      },
    };
  }),
}));

jest.mock("@/lib/middleware/rate-limit", () => ({
  withRateLimit: jest.fn(() => null),
}));

let txQueue = Promise.resolve();

function buildDb() {
  const api = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.users.get(where.id) ?? null,
      ),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) =>
        state.memberships
          .filter((m) => m.userId === where.userId)
          .map((m) => ({
            ...m,
            Account: { id: m.accountId, name: `Account ${m.accountId}` },
          })),
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_accountId: { userId: string; accountId: string } };
        }) =>
          state.memberships.find(
            (m) =>
              m.userId === where.userId_accountId.userId &&
              m.accountId === where.userId_accountId.accountId,
          ) ?? null,
      ),
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        state.memberships.find((m) => m.userId === where.userId) ?? null,
      ),
    },
    gym: {
      count: jest.fn(async ({ where }: { where: { accountId: string } }) =>
        state.gyms.filter((g) => g.accountId === where.accountId).length,
      ),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { OR?: Array<{ slug?: string; publicBookSlug?: string }> };
        }) =>
          state.gyms.find((g) =>
            where.OR?.some(
              (c) =>
                (c.slug && g.slug === c.slug) ||
                (c.publicBookSlug && g.publicBookSlug === c.publicBookSlug),
            ),
          ) ?? null,
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: Omit<MockGym, "id">;
        }) => {
          const gym: MockGym = {
            id: `gym-${state.gyms.length + 1}`,
            ...data,
          };
          state.gyms.push(gym);
          return gym;
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.auditLogs.push(data);
        return data;
      }),
    },
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(),
  };

  api.$transaction.mockImplementation(
    async <T>(cb: (tx: typeof api) => Promise<T>): Promise<T> => {
      const next = txQueue.then(() => cb(api));
      txQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  );

  return api;
}

const mockDb = buildDb();

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockDb;
  },
}));

jest.mock("@/lib/saas/entitlements", () => {
  const { NextResponse } = jest.requireActual("next/server");
  return {
    evaluateAccountEntitlement: jest.fn(async ({ accountId }: { accountId: string }) => ({
      accountId,
      accountStatus: state.accountStatus,
      isDemo: false,
      state: state.trialExpired
        ? "TRIAL_EXPIRED"
        : state.accountStatus === "TRIAL"
          ? "ACTIVE_TRIAL"
          : "ACTIVE_SUBSCRIPTION",
      canMutateWorkspace: !state.trialExpired && state.accountStatus !== "SUSPENDED",
      canAccessBilling: true,
      canSubmitPayment: true,
      canAccessSupport: true,
      dbNow: new Date("2026-11-27T08:00:00.000Z"),
      trialStartedAt: new Date("2026-11-25T08:00:00.000Z"),
      trialExpiresAt: state.trialExpired
        ? new Date("2026-11-27T07:00:00.000Z")
        : new Date("2026-11-27T10:00:00.000Z"),
      trialRemainingSeconds: state.trialExpired ? 0 : 7200,
      activeSubscription: state.trialExpired
        ? null
        : {
            id: state.accountStatus === "TRIAL" ? "sub-trial" : "sub-pro",
            planId: state.accountStatus === "TRIAL" ? "plan-trial" : "plan-pro",
            planSlug: state.accountStatus === "TRIAL" ? "trial-pro-48h" : "pro-monthly",
            planName: state.accountStatus === "TRIAL" ? "Free Trial (48 Hours)" : "Pro Multi-Branch",
            status: "ACTIVE",
            currentPeriodStart: new Date("2026-11-25T08:00:00.000Z"),
            currentPeriodEnd: new Date("2026-11-27T10:00:00.000Z"),
            maxMembers: state.accountStatus === "TRIAL" ? 10 : null,
            maxLocations: state.maxLocations,
          },
    })),
    enforceAccountOperation: jest.fn(async () => {
      if (state.trialExpired) {
        return NextResponse.json(
          { error: "Your 48-hour free trial has expired.", code: "TRIAL_EXPIRED" },
          { status: 402 },
        );
      }
      return null;
    }),
  };
});

import { POST } from "@/app/api/gyms/route";

function postRequest(body: unknown, headers?: Record<string, string>) {
  return new NextRequest("http://localhost:3000/api/gyms", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/gyms multi-branch creation", () => {
  beforeEach(() => {
    resetHarness();
  });

  it("allows account OWNER and account-wide ADMIN to add branches up to maxLocations and rejects 6th", async () => {
    for (let idx = 2; idx <= 5; idx++) {
      state.currentUserId = idx % 2 === 0 ? "usr-owner" : "usr-admin";
      const res = await POST(
        postRequest({ name: `Branch ${idx}`, slug: `branch-${idx}`, address: `Road ${idx}` }),
      );
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.gym.canonicalPath).toBe(`/g/branch-${idx}`);
    }
    expect(state.gyms).toHaveLength(5);
    expect(state.auditLogs).toHaveLength(4);

    // 6th location exceeds pro-monthly maxLocations=5
    const sixth = await POST(postRequest({ name: "Branch 6", slug: "branch-6" }));
    expect(sixth.status).toBe(409);
    const err = await sixth.json();
    expect(err.code).toBe("PLAN_LIMIT_EXCEEDED");
  });

  it("blocks adding a 2nd branch during the 48-hour free trial (1 location limit)", async () => {
    state.accountStatus = "TRIAL";
    state.maxLocations = 1;
    const second = await POST(postRequest({ name: "Trial Branch 2", slug: "trial-branch-2" }));
    expect(second.status).toBe(409);
    const err = await second.json();
    expect(err.code).toBe("PLAN_LIMIT_EXCEEDED");
    expect(err.error).toMatch(/48-hour free trial.*1 gym location/i);
  });

  it("enforces starter-monthly maxLocations=1 and prevents concurrent race creation past limit", async () => {
    state.maxLocations = 2; // 1 exists, allow only 1 more
    const [r1, r2] = await Promise.all([
      POST(postRequest({ name: "Race Branch 1", slug: "race-1" })),
      POST(postRequest({ name: "Race Branch 2", slug: "race-2" })),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(state.gyms).toHaveLength(2);
  });

  it("denies MANAGER, branch-scoped ADMIN, cross-tenant spoofing, and unprivileged Super Admin", async () => {
    state.currentUserId = "usr-manager";
    expect((await POST(postRequest({ name: "Mgr Branch" }))).status).toBe(403);

    state.currentUserId = "usr-branch-admin";
    expect((await POST(postRequest({ name: "Scoped Branch" }))).status).toBe(403);

    // Foreign account header rejected strictly without silent fallback
    state.currentUserId = "usr-foreign";
    const foreignAttempt = await POST(
      postRequest({ name: "Cross Tenant" }, { "x-account-id": "acc-a" }),
    );
    expect(foreignAttempt.status).toBe(403);

    // Super Admin without OWNER/ADMIN membership on acc-a cannot bypass tenant isolation
    state.currentUserId = "usr-superadmin";
    const superAdminAttempt = await POST(
      postRequest({ name: "Super Bypass" }, { "x-account-id": "acc-a" }),
    );
    expect(superAdminAttempt.status).toBe(403);
    expect(state.gyms).toHaveLength(1);
  });

  it("blocks branch creation on expired trial (402), reserved/duplicate slugs, and strict schema fields", async () => {
    state.trialExpired = true;
    const expiredRes = await POST(postRequest({ name: "Blocked Branch" }));
    expect(expiredRes.status).toBe(402);

    state.trialExpired = false;
    expect(
      (await POST(postRequest({ name: "Reserved", slug: "super-admin" }))).status,
    ).toBe(400);
    expect(
      (await POST(postRequest({ name: "Duplicate", slug: "main-hq" }))).status,
    ).toBe(409);
    expect(
      (await POST(postRequest({ name: "Tampered", accountId: "acc-b" }))).status,
    ).toBe(400);
  });
});
