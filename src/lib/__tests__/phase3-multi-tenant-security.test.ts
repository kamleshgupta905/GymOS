/**
 * Phase C Complete Multi-Tenant Security Test Suite (Mocked DB / No PostgreSQL required).
 * Covers all 10 required isolation, RBAC, mustChangePassword, PG RateLimitBucket,
 * account-level (gymId: null), member-session, and production gate scenarios.
 */
import { NextRequest } from "next/server";
import { issueMemberToken } from "@/domains/member-auth/session";
import type { Session } from "next-auth";
import { getToken } from "next-auth/jwt";

const ACC_A = "00000000-0000-4000-8000-000000000a01";
const ACC_B = "00000000-0000-4000-8000-000000000b01";
const GYM_A1 = "00000000-0000-4000-8000-00000000aa01";
const GYM_A2 = "00000000-0000-4000-8000-00000000aa02";
const GYM_B1 = "00000000-0000-4000-8000-00000000bb01";

type MockMember = {
  id: string;
  gymId: string;
  name: string;
  phone: string;
  email: string | null;
  status: "ACTIVE" | "EXPIRED";
  joinDate: Date;
  deletedAt: Date | null;
  nextRenewalDate?: Date;
  lastPaymentDate?: Date;
  Membership?: Array<{ id: string; gymId: string; memberId: string; endDate: Date; lifecycleStatus: string }>;
};

type MockPayment = {
  id: string;
  gymId: string;
  memberId: string;
  amount: number;
  paymentDate: Date;
  receivedAt: Date;
  Member?: { name: string };
};

type MockAccountMembership = {
  userId: string;
  accountId: string;
  gymId: string | null;
  role: "OWNER" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TRAINER" | "STAFF";
  isActive: boolean;
};

const state = {
  session: null as Session | null,
  accounts: new Map<string, { id: string; name: string }>([
    [ACC_A, { id: ACC_A, name: "Account A" }],
    [ACC_B, { id: ACC_B, name: "Account B" }],
  ]),
  gyms: new Map<string, { id: string; accountId: string; name: string; address: string | null }>([
    [GYM_A1, { id: GYM_A1, accountId: ACC_A, name: "Gym A1", address: null }],
    [GYM_A2, { id: GYM_A2, accountId: ACC_A, name: "Gym A2", address: null }],
    [GYM_B1, { id: GYM_B1, accountId: ACC_B, name: "Gym B1", address: null }],
  ]),
  users: new Map<
    string,
    {
      id: string;
      accountId: string | null;
      contactNumber: string;
      email: string | null;
      name: string;
      role: "ADMIN" | "SUB_ADMIN";
      isActive: boolean;
      isSuperAdmin: boolean;
      mustChangePassword: boolean;
      passwordHash: string | null;
      isTrainer?: boolean;
      commissionRate?: number | null;
    }
  >(),
  membershipsAcc: [] as MockAccountMembership[],
  members: new Map<string, MockMember>(),
  payments: new Map<string, MockPayment>(),
  memberMemberships: [] as Array<{
    id: string;
    gymId: string;
    memberId: string;
    planId: string;
    startDate: Date;
    endDate: Date;
    amount: number;
    lifecycleStatus: string;
    sourcePaymentId?: string | null;
    Plan?: { name: string };
  }>,
  trainerClients: [] as Array<{ gymId: string; trainerId: string; memberId: string; isActive: boolean }>,
  rateBuckets: new Map<string, { count: number; windowExpiresAt: Date }>(),
  auditLogs: [] as Array<Record<string, unknown>>,
};

const mockCookieMap = new Map<string, string>();
jest.mock("next/headers", () => ({
  cookies: jest.fn(async () => ({
    get: (name: string) => {
      const value = mockCookieMap.get(name);
      return value ? { value } : undefined;
    },
  })),
}));

const mockListSupplementGstInvoices = jest.fn<
  Promise<unknown[]>,
  [string, unknown]
>(async () => []);
jest.mock("@/domains/commerce/products", () => ({
  listProducts: jest.fn(async () => []),
}));
jest.mock("@/domains/commerce/gst-invoice", () => ({
  listSupplementGstInvoices: (gymId: string, opts: unknown) =>
    mockListSupplementGstInvoices(gymId, opts),
}));

jest.mock("next-auth/jwt", () => ({
  getToken: jest.fn(),
}));

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => state.session),
}));

jest.mock("@/lib/audit-logger", () => ({
  logAction: jest.fn(async () => undefined),
}));

jest.mock("@/lib/middleware/rate-limit", () => ({
  withRateLimit: jest.fn(() => null),
}));

jest.mock("@/lib/prisma", () => {
  const mockPrisma: Record<string, unknown> = {
    memberIdentity: { findFirst: jest.fn(async ({ where }: { where: { memberId: string; gymId: string; version: number } }) => {
      const member = state.members.get(where.memberId);
      return member && member.gymId === where.gymId && !member.deletedAt && where.version === 1 ? { memberId: where.memberId, gymId: member.gymId } : null;
    }) },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.accounts.get(where.id) ?? null,
      ),
    },
    gym: {
      findMany: jest.fn(async ({ where }: { where?: { accountId?: string; id?: string } }) => {
        return [...state.gyms.values()].filter((g) => {
          if (where?.accountId && g.accountId !== where.accountId) return false;
          if (where?.id && g.id !== where.id) return false;
          return true;
        });
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: string; accountId?: string } }) => {
        const g = state.gyms.get(where.id);
        if (!g) return null;
        if (where.accountId && g.accountId !== where.accountId) return null;
        return g;
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.gyms.get(where.id) ?? null,
      ),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId?: string; accountId?: string; isActive?: boolean } }) =>
        state.membershipsAcc
          .filter((m) => {
            if (where.userId && m.userId !== where.userId) return false;
            if (where.accountId && m.accountId !== where.accountId) return false;
            if (where.isActive !== undefined && m.isActive !== where.isActive) return false;
            return true;
          })
          .map((m) => ({
            ...m,
            Account: state.accounts.get(m.accountId)!,
          })),
      ),
      findFirst: jest.fn(async ({ where }: { where: { userId: string; accountId: string; isActive?: boolean } }) =>
        state.membershipsAcc.find(
          (m) =>
            m.userId === where.userId &&
            m.accountId === where.accountId &&
            (where.isActive === undefined || m.isActive === where.isActive),
        ) ?? null,
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_accountId: { userId: string; accountId: string } };
        }) =>
          state.membershipsAcc.find(
            (m) =>
              m.userId === where.userId_accountId.userId &&
              m.accountId === where.userId_accountId.accountId,
          ) ?? null,
      ),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; contactNumber?: string; email?: string } }) => {
        for (const u of state.users.values()) {
          if (where.id && u.id === where.id) return u;
          if (where.contactNumber && u.contactNumber === where.contactNumber) return u;
          if (where.email && u.email === where.email) return u;
        }
        return null;
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        for (const u of state.users.values()) {
          if (where.OR && Array.isArray(where.OR)) {
            const match = where.OR.some((c: Record<string, unknown>) =>
              (c.email && u.email === c.email) || (c.contactNumber && u.contactNumber === c.contactNumber),
            );
            if (match) return u;
          }
          if (where.id && u.id === where.id) return u;
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: { where?: { accountId?: string; id?: { in: string[] }; isSuperAdmin?: boolean } }) =>
        [...state.users.values()].filter((u) => {
          if (where?.accountId && u.accountId !== where.accountId) return false;
          if (where?.id?.in && !where.id.in.includes(u.id)) return false;
          if (where?.isSuperAdmin !== undefined && u.isSuperAdmin !== where.isSuperAdmin) return false;
          return true;
        }),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.get(where.id);
        if (!u) throw new Error("User not found");
        Object.assign(u, data);
        return u;
      }),
    },
    member: {
      findFirst: jest.fn(async ({ where }: { where: { id?: string; gymId?: string } }) => {
        for (const m of state.members.values()) {
          if (where.id && m.id !== where.id) continue;
          if (where.gymId && m.gymId !== where.gymId) continue;
          return { ...m, Membership: state.memberMemberships.filter((ms) => ms.memberId === m.id && ms.gymId === m.gymId) };
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: { where?: { gymId?: string } }) =>
        [...state.members.values()].filter((m) => (!where?.gymId || m.gymId === where.gymId)),
      ),
      count: jest.fn(async ({ where }: { where?: { gymId?: string } } = {}) =>
        [...state.members.values()].filter((m) => (!where?.gymId || m.gymId === where.gymId)).length,
      ),
      updateMany: jest.fn(
        async ({ where, data }: { where: { id: string; gymId: string }; data: Record<string, unknown> }) => {
          const m = state.members.get(where.id);
          if (!m || m.gymId !== where.gymId) return { count: 0 };
          Object.assign(m, data);
          return { count: 1 };
        },
      ),
    },
    payment: {
      findFirst: jest.fn(async ({ where }: { where: { id?: string; gymId?: string } }) => {
        for (const p of state.payments.values()) {
          if (where.id && p.id !== where.id) continue;
          if (where.gymId && p.gymId !== where.gymId) continue;
          return p;
        }
        return null;
      }),
      deleteMany: jest.fn(async ({ where }: { where: { id: string; gymId: string } }) => {
        const p = state.payments.get(where.id);
        if (!p || p.gymId !== where.gymId) return { count: 0 };
        state.payments.delete(where.id);
        return { count: 1 };
      }),
      aggregate: jest.fn(async () => ({ _sum: { amount: 0 } })),
    },
    membership: {
      findFirst: jest.fn(
        async ({ where }: { where: { memberId?: string; gymId?: string } }) =>
          state.memberMemberships.find(
            (ms) =>
              (!where.memberId || ms.memberId === where.memberId) &&
              (!where.gymId || ms.gymId === where.gymId),
          ) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where?: { gymId?: string } }) =>
        state.memberMemberships.filter((ms) => (!where?.gymId || ms.gymId === where.gymId)),
      ),
      updateMany: jest.fn(
        async ({ where, data }: { where: { id: string; gymId: string }; data: Record<string, unknown> }) => {
          const row = state.memberMemberships.find((ms) => ms.id === where.id && ms.gymId === where.gymId);
          if (!row) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    trainerClient: {
      findFirst: jest.fn(
        async ({ where }: { where: { gymId: string; trainerId: string; memberId: string; isActive?: boolean } }) =>
          state.trainerClients.find(
            (tc) =>
              tc.gymId === where.gymId &&
              tc.trainerId === where.trainerId &&
              tc.memberId === where.memberId &&
              (where.isActive === undefined || tc.isActive === where.isActive),
          ) ?? null,
      ),
    },
    trainerCommission: {
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    plan: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; gymId: string } }) => ({
        id: where.id,
        gymId: where.gymId,
        durationDays: 30,
        price: 1000,
      })),
    },
    expectedPayment: { updateMany: jest.fn(async () => ({ count: 0 })) },
    expense: { aggregate: jest.fn(async () => ({ _sum: { amount: 0 } })) },
    salary: { aggregate: jest.fn(async () => ({ _sum: { amount: 0 } })) },
    bill: { aggregate: jest.fn(async () => ({ _sum: { dueAmount: 0 } })) },
    attendance: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.auditLogs.push(data);
        return data;
      }),
    },
    $queryRaw: jest.fn(async (sqlObj: { strings: string[]; values: unknown[] }) => {
      const sqlText = sqlObj.strings.join("?");
      const key = String(sqlObj.values[0] ?? "");
      if (sqlText.includes("SELECT")) {
        const b = state.rateBuckets.get(key);
        if (!b || b.windowExpiresAt.getTime() <= Date.now()) return [];
        return [b];
      }
      if (sqlText.includes("INSERT INTO \"RateLimitBucket\"")) {
        const existing = state.rateBuckets.get(key);
        const now = Date.now();
        if (!existing || existing.windowExpiresAt.getTime() <= now) {
          const b = { count: 1, windowExpiresAt: new Date(now + 5 * 60 * 1000) };
          state.rateBuckets.set(key, b);
          return [b];
        }
        existing.count += 1;
        if (existing.count >= 5) {
          existing.windowExpiresAt = new Date(now + 15 * 60 * 1000);
        }
        return [existing];
      }
      return [];
    }),
    $executeRaw: jest.fn(async (sqlObj: { values: unknown[] }) => {
      const key = String(sqlObj.values[0] ?? "");
      state.rateBuckets.delete(key);
      return 1;
    }),
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
      if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(mockPrisma);
      return Promise.all(arg as Array<Promise<unknown>>);
    }),
  };
  return { prisma: mockPrisma };
});

import { deleteDuplicatePayment } from "@/lib/services/payment.service";
import {
  hasActiveMembership,
  getCurrentMembership,
  shouldExtendMembership,
  createOrExtendMembership,
} from "@/lib/services/membership.service";
import { updateMemberStatusIfExpired } from "@/lib/services/status-updater.service";
import { getNextSequentialMemberId, getProtectedMemberStats } from "@/lib/member-protection";
import { listAccountsForUser, getAccountMemberRole } from "@/lib/account-scope";
import { listGymsForUser, userCanAccessGym, isDemoModeEnabled } from "@/lib/gym-scope";
import { middleware } from "@/middleware";
import { checkLoginAllowed, recordFailedLogin, clearLoginAttempts } from "@/lib/auth-security";
import { signupHandler } from "@/domains/identity/handlers/signup";
import { validateServerEnv } from "@/lib/security/env";
import { signMemberSession, verifyMemberSession } from "@/lib/member-session";
import { GET as getMemberRoute } from "@/app/api/members/[id]/route";
import { GET as getDietPlanRoute, POST as postDietPlanRoute } from "@/app/api/members/[id]/diet-plan/route";
import { DELETE as deletePaymentRoute } from "@/app/api/payments/[id]/route";
import { GET as getAttendanceRoute, POST as postAttendanceRoute } from "@/app/api/attendance/route";
import { GET as getCashflowRoute } from "@/app/api/analytics/cashflow/route";
import { GET as getCommissionsRoute, POST as postCommissionsRoute } from "@/app/api/trainers/commissions/route";
import { GET as getWhatsAppRoute, POST as postWhatsAppRoute } from "@/app/api/communications/whatsapp/route";
import { GET as getMemberSupplementsRoute } from "@/app/api/member/supplements/route";
import { updateUserBodySchema, updateUserForAccount } from "@/domains/platform/users/handlers/user-crud";

function makeReq(url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) {
  return new NextRequest(url, {
    method: init?.method ?? "GET",
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

describe("Phase C Multi-Tenant Security Verification", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    state.session = null;
    state.users.clear();
    state.membershipsAcc.length = 0;
    state.members.clear();
    state.payments.clear();
    state.memberMemberships.length = 0;
    state.trainerClients.length = 0;
    state.rateBuckets.clear();
    state.auditLogs.length = 0;

    state.users.set("owner-a", {
      id: "owner-a",
      accountId: ACC_A,
      contactNumber: "9000000001",
      email: "owner-a@test.local",
      name: "Owner A",
      role: "ADMIN",
      isActive: true,
      isSuperAdmin: false,
      mustChangePassword: false,
      passwordHash: "hash",
    });
    state.membershipsAcc.push({
      userId: "owner-a",
      accountId: ACC_A,
      gymId: null,
      role: "OWNER",
      isActive: true,
    });

    state.users.set("trainer-a", {
      id: "trainer-a",
      accountId: ACC_A,
      contactNumber: "9000000002",
      email: null,
      name: "Trainer A",
      role: "ADMIN", // Legacy mismatch: AccountMembership TRAINER must restrict!
      isActive: true,
      isSuperAdmin: false,
      mustChangePassword: false,
      passwordHash: "hash",
      isTrainer: true,
    });
    state.membershipsAcc.push({
      userId: "trainer-a",
      accountId: ACC_A,
      gymId: GYM_A1,
      role: "TRAINER",
      isActive: true,
    });

    state.users.set("branch-mgr-a1", {
      id: "branch-mgr-a1",
      accountId: ACC_A,
      contactNumber: "9000000003",
      email: null,
      name: "Branch Manager A1",
      role: "SUB_ADMIN",
      isActive: true,
      isSuperAdmin: false,
      mustChangePassword: false,
      passwordHash: "hash",
    });
    state.membershipsAcc.push({
      userId: "branch-mgr-a1",
      accountId: ACC_A,
      gymId: GYM_A1,
      role: "MANAGER",
      isActive: true,
    });

    state.users.set("super-admin", {
      id: "super-admin",
      accountId: null,
      contactNumber: "9999999999",
      email: "sa@gymos.local",
      name: "Super Admin",
      role: "ADMIN",
      isActive: true,
      isSuperAdmin: true,
      mustChangePassword: false,
      passwordHash: "hash",
    });

    state.members.set("mem-a1", {
      id: "MEM-610",
      gymId: GYM_A1,
      name: "Member A1",
      phone: "9111111111",
      email: null,
      status: "ACTIVE",
      joinDate: new Date("2026-01-01"),
      deletedAt: null,
    });
    state.members.set("mem-a2", {
      id: "MEM-611",
      gymId: GYM_A1,
      name: "Member A2 Unassigned",
      phone: "9111111112",
      email: null,
      status: "ACTIVE",
      joinDate: new Date("2026-01-01"),
      deletedAt: null,
    });
    state.members.set("mem-b1", {
      id: "MEM-900",
      gymId: GYM_B1,
      name: "Member B1",
      phone: "9222222222",
      email: null,
      status: "ACTIVE",
      joinDate: new Date("2026-01-01"),
      deletedAt: null,
    });
    state.memberMemberships.push({
      id: "ms-b1",
      gymId: GYM_B1,
      memberId: "mem-b1",
      planId: "monthly",
      startDate: new Date("2025-01-01"),
      endDate: new Date("2025-01-31"),
      amount: 1000,
      lifecycleStatus: "ONGOING",
    });
    state.payments.set("pay-b1", {
      id: "pay-b1",
      gymId: GYM_B1,
      memberId: "mem-b1",
      amount: 1000,
      paymentDate: new Date("2026-01-01"),
      receivedAt: new Date("2026-01-01"),
    });
    state.trainerClients.push({
      gymId: GYM_A1,
      trainerId: "trainer-a",
      memberId: "mem-a1",
      isActive: true,
    });
  });

  it("1. Tenant A cannot read Tenant B member (API + services + protection stats)", async () => {
    state.session = { user: { id: "owner-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const crossGymRes = await getMemberRoute(
      makeReq(`http://localhost:3000/api/members/mem-b1?gymId=${GYM_B1}`),
      { params: Promise.resolve({ id: "mem-b1" }) },
    );
    expect(crossGymRes.status).toBe(403);

    const sameGymRes = await getMemberRoute(
      makeReq("http://localhost:3000/api/members/mem-b1"),
      { params: Promise.resolve({ id: "mem-b1" }) },
    );
    expect(sameGymRes.status).toBe(404);

    // MEM-900 in Gym B must not pollute Gym A sequential counter or stats
    const nextCodeA = await getNextSequentialMemberId(GYM_A1);
    expect(nextCodeA).toBe("MEM-612");
    const statsA = await getProtectedMemberStats(GYM_A1);
    expect(statsA.totalMembers).toBe(2);
  });

  it("2. Tenant A cannot read or update Tenant B membership", async () => {
    await expect(hasActiveMembership("mem-b1", GYM_A1)).resolves.toBe(false);
    await expect(getCurrentMembership("mem-b1", GYM_A1)).resolves.toBeNull();
    await expect(shouldExtendMembership("mem-b1", GYM_A1)).resolves.toEqual({ shouldExtend: false });
    await expect(
      createOrExtendMembership({
        memberId: "mem-b1",
        gymId: GYM_A1,
        planId: "monthly",
        amount: 1000,
        paymentDate: new Date(),
        userId: "owner-a",
      }),
    ).rejects.toThrow("Member not found for membership");
    await expect(updateMemberStatusIfExpired("mem-b1", GYM_A1)).resolves.toBe(false);
    expect(state.members.get("mem-b1")?.status).toBe("ACTIVE");
  });

  it("3. Tenant A cannot delete Tenant B payment", async () => {
    await expect(
      deleteDuplicatePayment("pay-b1", GYM_A1, "owner-a", "cross-tenant test"),
    ).rejects.toThrow("Payment not found");
    expect(state.payments.has("pay-b1")).toBe(true);

    state.session = { user: { id: "owner-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const routeRes = await deletePaymentRoute(
      makeReq("http://localhost:3000/api/payments/pay-b1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "pay-b1" }) },
    );
    expect(routeRes.status).toBe(404);
    expect(state.payments.has("pay-b1")).toBe(true);
  });

  it("isolates WhatsApp connection reads and mutations across tenants", async () => {
    state.session = { user: { id: "owner-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const read = await getWhatsAppRoute(makeReq(`http://localhost:3000/api/communications/whatsapp?gymId=${GYM_B1}`));
    expect(read.status).toBe(403);
    const write = await postWhatsAppRoute(makeReq(`http://localhost:3000/api/communications/whatsapp?gymId=${GYM_B1}`, { method: "POST", body: { action: "control", command: "disconnect" } }));
    expect(write.status).toBe(403);
  });

  it("4. Tenant A cannot view or record Tenant B attendance", async () => {
    state.session = { user: { id: "owner-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const viewB = await getAttendanceRoute(
      makeReq(`http://localhost:3000/api/attendance?gymId=${GYM_B1}`),
    );
    expect(viewB.status).toBe(403);

    const recordB = await postAttendanceRoute(
      makeReq("http://localhost:3000/api/attendance", {
        method: "POST",
        headers: { "x-gym-id": GYM_B1 },
        body: { memberId: "mem-b1" },
      }),
    );
    expect(recordB.status).toBe(403);
  });

  it("5. Tenant A cannot view Tenant B reports & unauthorized roles lose report access", async () => {
    state.session = { user: { id: "owner-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const crossReport = await getCashflowRoute(
      makeReq(`http://localhost:3000/api/analytics/cashflow?gymId=${GYM_B1}`),
    );
    expect(crossReport.status).toBe(403);

    // TRAINER lacks canViewReports even on their own gym
    state.session = { user: { id: "trainer-a", role: "ADMIN", mustChangePassword: false }, expires: "" };
    const trainerReport = await getCashflowRoute(
      makeReq(`http://localhost:3000/api/analytics/cashflow?gymId=${GYM_A1}`),
    );
    expect(trainerReport.status).toBe(403);
  });

  it("6. Trainer cannot view/edit unassigned clients or mint/read other trainers' commissions", async () => {
    state.session = { user: { id: "trainer-a", role: "ADMIN", mustChangePassword: false }, expires: "" };

    // Assigned client succeeds
    const assignedDiet = await getDietPlanRoute(
      makeReq(`http://localhost:3000/api/members/mem-a1/diet-plan?gymId=${GYM_A1}`),
      { params: Promise.resolve({ id: "mem-a1" }) },
    );
    expect(assignedDiet.status).not.toBe(403);

    // Unassigned client is rejected with 403
    const unassignedDiet = await getDietPlanRoute(
      makeReq(`http://localhost:3000/api/members/mem-a2/diet-plan?gymId=${GYM_A1}`),
      { params: Promise.resolve({ id: "mem-a2" }) },
    );
    expect(unassignedDiet.status).toBe(403);

    const unassignedEdit = await postDietPlanRoute(
      makeReq(`http://localhost:3000/api/members/mem-a2/diet-plan?gymId=${GYM_A1}`, {
        method: "POST",
        body: { title: "Cut" },
      }),
      { params: Promise.resolve({ id: "mem-a2" }) },
    );
    expect(unassignedEdit.status).toBe(403);

    // Other trainer commissions forbidden
    const otherComm = await getCommissionsRoute(
      makeReq(`http://localhost:3000/api/trainers/commissions?trainerId=other-trainer`),
    );
    expect(otherComm.status).toBe(403);

    // Trainer cannot create commissions
    const createComm = await postCommissionsRoute(
      makeReq("http://localhost:3000/api/trainers/commissions", {
        method: "POST",
        body: { trainerId: "trainer-a", memberId: "mem-a1", baseAmount: 1000, month: 1, year: 2026 },
      }),
    );
    expect(createComm.status).toBe(403);
  });

  it("7. Member A cannot access Member B / other gym data or forge secretless sessions in production", async () => {
    const tokenA = signMemberSession("mem-a1", GYM_A1);
    const verified = verifyMemberSession(tokenA);
    expect(verified).toEqual({ memberId: "mem-a1", gymId: GYM_A1 });

    // Cross-gym supplement query is 403 if session is valid and cookie sent
    mockCookieMap.clear();
    process.env.MEMBER_SESSION_SECRET = "test-member-secret-at-least-32-characters";
    const memberCookie = issueMemberToken("mem-a1", GYM_A1, 1);
    mockCookieMap.set("gymos_member", memberCookie);
    const res = await getMemberSupplementsRoute(
      new NextRequest(`http://localhost:3000/api/member/supplements?gymId=${GYM_B1}`, { headers: { cookie: `gymos_member=${memberCookie}` } }),
    );
    expect(res.status).toBe(403);

    // Same-gym request filters invoices strictly to Member A only (never Member B)
    const ownRes = await getMemberSupplementsRoute(
      new NextRequest(`http://localhost:3000/api/member/supplements?gymId=${GYM_A1}`, { headers: { cookie: `gymos_member=${memberCookie}` } }),
    );
    expect(ownRes.status).toBe(200);
    expect(mockListSupplementGstInvoices).toHaveBeenCalledWith(GYM_A1, {
      memberId: "mem-a1",
      limit: 20,
    });

    // Production without NEXTAUTH_SECRET / MEMBER_SESSION_SECRET fails closed
    const mutableEnv = process.env as Record<string, string | undefined>;
    const origEnv = mutableEnv.NODE_ENV;
    const origNext = mutableEnv.NEXTAUTH_SECRET;
    const origMem = mutableEnv.MEMBER_SESSION_SECRET;
    mutableEnv.NODE_ENV = "production";
    delete mutableEnv.NEXTAUTH_SECRET;
    delete mutableEnv.MEMBER_SESSION_SECRET;
    try {
      expect(() => signMemberSession("mem-a1", GYM_A1)).toThrow();
      expect(verifyMemberSession(tokenA)).toBeNull();
    } finally {
      mutableEnv.NODE_ENV = origEnv;
      if (origNext) mutableEnv.NEXTAUTH_SECRET = origNext;
      if (origMem) mutableEnv.MEMBER_SESSION_SECRET = origMem;
    }
  });

  it("8. Non-Super Admin cannot escalate via user payload or touch Super Admin", async () => {
    // Reject extra privileged fields like isSuperAdmin / accountId at schema level
    expect(() =>
      updateUserBodySchema.parse({ name: "Hacker", isSuperAdmin: true }),
    ).toThrow();
    expect(() =>
      updateUserBodySchema.parse({ name: "Hacker", accountId: ACC_B }),
    ).toThrow();

    // Non-Super Admin gym admin cannot access or modify a Super Admin user even in same scope
    state.users.get("super-admin")!.accountId = ACC_A;
    state.session = { user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false }, expires: "" };
    const updRes = await updateUserForAccount(
      state.session,
      makeReq("http://localhost:3000/api/users/super-admin", { method: "PUT" }),
      "super-admin",
      { name: "Compromised" },
    );
    expect(updRes.status).toBe(404);
  });

  it("9. Account-level user (gymId: null) sees all account gyms; branch-scoped user sees only their branch", async () => {
    const ownerGyms = await listGymsForUser("owner-a");
    expect(ownerGyms.map((g) => g.id).sort()).toEqual([GYM_A1, GYM_A2]);
    await expect(userCanAccessGym("owner-a", GYM_A1)).resolves.toBe(true);
    await expect(userCanAccessGym("owner-a", GYM_A2)).resolves.toBe(true);
    await expect(userCanAccessGym("owner-a", GYM_B1)).resolves.toBe(false);
    await expect(getAccountMemberRole("owner-a", ACC_A, GYM_A2)).resolves.toBe("OWNER");

    const branchGyms = await listGymsForUser("branch-mgr-a1");
    expect(branchGyms.map((g) => g.id)).toEqual([GYM_A1]);
    await expect(userCanAccessGym("branch-mgr-a1", GYM_A1)).resolves.toBe(true);
    await expect(userCanAccessGym("branch-mgr-a1", GYM_A2)).resolves.toBe(false);
    await expect(getAccountMemberRole("branch-mgr-a1", ACC_A, GYM_A2)).resolves.toBeNull();
  });

  it("10. mustChangePassword enforcement, PostgreSQL login lockout, and production gates", async () => {
    // 10a. mustChangePassword blocks middleware + API handlers
    (getToken as jest.Mock).mockResolvedValue({
      id: "owner-a",
      isActive: true,
      mustChangePassword: true,
    });
    const pageRedirect = await middleware(makeReq("http://localhost:3000/dashboard/members"));
    expect(pageRedirect.status).toBe(307);
    expect(pageRedirect.headers.get("location")).toContain("/change-password");

    const apiBlock = await middleware(makeReq("http://localhost:3000/api/members"));
    expect(apiBlock.status).toBe(403);
    expect(await apiBlock.json()).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });

    // Allow /change-password itself
    const allowChangePage = await middleware(makeReq("http://localhost:3000/change-password"));
    expect(allowChangePage.status).toBe(200);

    // 10b. PostgreSQL RateLimitBucket login brute-force lockout (case/whitespace normalized)
    for (let i = 0; i < 4; i++) {
      const r = await recordFailedLogin(" Owner-A@test.local ");
      expect(r.source).toBe("postgres");
      expect(r.locked).toBe(false);
    }
    const fifth = await recordFailedLogin("owner-a@test.local");
    expect(fifth.source).toBe("postgres");
    expect(fifth.locked).toBe(true);

    const blockedGate = await checkLoginAllowed("OWNER-A@test.local");
    expect(blockedGate.allowed).toBe(false);
    expect(blockedGate.source).toBe("postgres");

    await clearLoginAttempts("owner-a@test.local");
    const clearedGate = await checkLoginAllowed("owner-a@test.local");
    expect(clearedGate.allowed).toBe(true);

    // 10c. Signup & Demo production gates
    const mutableEnv = process.env as Record<string, string | undefined>;
    const prevSignup = mutableEnv.ENABLE_PUBLIC_SIGNUP;
    const prevDemo = mutableEnv.ENABLE_PUBLIC_DEMO;
    const prevAuto = mutableEnv.ALLOW_DEMO_ACCOUNT_AUTO_LINK;
    const prevEnv = mutableEnv.NODE_ENV;
    mutableEnv.ENABLE_PUBLIC_SIGNUP = "false";
    mutableEnv.ENABLE_PUBLIC_DEMO = "false";
    mutableEnv.ALLOW_DEMO_ACCOUNT_AUTO_LINK = "false";
    try {
      const signupRes = await signupHandler(
        makeReq("http://localhost:3000/api/auth/signup", {
          method: "POST",
          body: { email: "new@test.local", password: "Password123!", name: "Test" },
        }),
      );
      expect(signupRes.status).toBe(403);
      expect(isDemoModeEnabled()).toBe(false);
      await expect(listAccountsForUser("orphan-user")).resolves.toEqual([]);

      mutableEnv.NODE_ENV = "production";
      mutableEnv.ENABLE_PUBLIC_DEMO = "true";
      const envRes = validateServerEnv();
      expect(envRes.ok).toBe(false);
    } finally {
      mutableEnv.NODE_ENV = prevEnv;
      mutableEnv.ENABLE_PUBLIC_SIGNUP = prevSignup;
      mutableEnv.ENABLE_PUBLIC_DEMO = prevDemo;
      mutableEnv.ALLOW_DEMO_ACCOUNT_AUTO_LINK = prevAuto;
    }
  });
});
