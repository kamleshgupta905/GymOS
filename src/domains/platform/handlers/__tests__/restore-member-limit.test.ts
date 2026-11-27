import type { AccountMemberRole, PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type { Session } from "next-auth";

const ACC_ID = "00000000-0000-4000-8000-000000000a01";
const GYM_ID = "00000000-0000-4000-8000-00000000aa01";

type MockMember = {
  id: string;
  gymId: string;
  deletedAt: Date | null;
};

const state = {
  session: null as Session | null,
  accountStatus: "ACTIVE" as "ACTIVE" | "TRIAL" | "EXPIRED" | "SUSPENDED",
  maxMembers: 150 as number | null,
  members: new Map<string, MockMember>(),
  memberships: new Map<string, { role: AccountMemberRole; gymId: string | null; isActive: boolean }>(),
  lockChain: Promise.resolve(),
  beforeCountHook: null as null | (() => Promise<void>),
  advisoryLocks: [] as string[],
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => state.session),
}));

jest.mock("@/lib/prisma", () => {
  const txClient = {
    $executeRaw: jest.fn(async (sqlObj: { values?: unknown[]; strings?: readonly string[] }) => {
      const joined = (sqlObj?.strings ?? []).join(" ");
      if (joined.includes("pg_advisory_xact_lock")) {
        const lockKey = String(sqlObj?.values?.[0] ?? "unknown");
        state.advisoryLocks.push(lockKey);
      }
      return 1;
    }),
    $queryRaw: jest.fn(async () => [
      {
        id: ACC_ID,
        status: state.accountStatus,
        isDemo: false,
        trialStartedAt: null,
        trialExpiresAt: null,
        dbNow: new Date("2026-11-27T00:00:00.000Z"),
      },
    ]),
    gym: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === GYM_ID ? { id: GYM_ID, accountId: ACC_ID } : null,
      ),
      findMany: jest.fn(async () => [{ id: GYM_ID, name: "Alpha Gym", address: null }]),
    },
    saasSubscription: {
      findMany: jest.fn(async () => [
        {
          id: "sub-starter",
          planId: "plan-starter",
          status: "ACTIVE",
          currentPeriodStart: new Date("2026-11-01T00:00:00.000Z"),
          currentPeriodEnd: new Date("2026-12-01T00:00:00.000Z"),
          SaasPlan: {
            slug: "starter-monthly",
            name: "Starter",
            maxMembers: state.maxMembers,
            maxLocations: 1,
          },
        },
      ]),
    },
    member: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; gymId: string } }) => {
        const m = state.members.get(where.id);
        return m && m.gymId === where.gymId ? { ...m } : null;
      }),
      count: jest.fn(async ({ where }: { where?: { deletedAt?: null } }) => {
        if (state.beforeCountHook) {
          const hook = state.beforeCountHook;
          state.beforeCountHook = null;
          await hook();
        }
        let n = 0;
        for (const m of state.members.values()) {
          if (where?.deletedAt === null && m.deletedAt !== null) continue;
          n += 1;
        }
        return n;
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; gymId: string; deletedAt?: { not: null } };
          data: { deletedAt: Date | null };
        }) => {
          const m = state.members.get(where.id);
          if (!m || m.gymId !== where.gymId) return { count: 0 };
          if (where.deletedAt && m.deletedAt === null) return { count: 0 };
          m.deletedAt = data.deletedAt;
          return { count: 1 };
        },
      ),
    },
  };

  const rootClient = {
    ...txClient,
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      // Serialize transaction execution to mirror PostgreSQL pg_advisory_xact_lock on saas_limit
      const prev = state.lockChain;
      let release!: () => void;
      state.lockChain = new Promise((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        return await fn(txClient);
      } finally {
        release();
      }
    }),
    account: {
      findUnique: jest.fn(async () => ({
        id: ACC_ID,
        name: "Alpha Account",
        status: state.accountStatus,
        isDemo: false,
        trialStartedAt: null,
        trialExpiresAt: null,
      })),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const rec = state.memberships.get(where.userId);
        return rec
          ? [{ ...rec, Account: { id: ACC_ID, name: "Alpha Account" } }]
          : [];
      }),
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        state.memberships.get(where.userId) ?? null,
      ),
      findUnique: jest.fn(
        async ({ where }: { where: { userId_accountId: { userId: string } } }) =>
          state.memberships.get(where.userId_accountId.userId) ?? null,
      ),
    },
    user: {
      findUnique: jest.fn(async () => null),
    },
  };

  return { prisma: rootClient };
});

import { prisma } from "@/lib/prisma";
import { restoreEntityHandler } from "@/domains/platform/handlers/restore";
import { assertAccountPlanLimitInTx, SaasSubscriptionError } from "@/lib/saas/subscriptions";

function seedMembers(activeCount: number, deletedCount: number) {
  state.members.clear();
  for (let i = 1; i <= activeCount; i++) {
    state.members.set(`mem-active-${i}`, {
      id: `mem-active-${i}`,
      gymId: GYM_ID,
      deletedAt: null,
    });
  }
  for (let i = 1; i <= deletedCount; i++) {
    state.members.set(`mem-del-${i}`, {
      id: `mem-del-${i}`,
      gymId: GYM_ID,
      deletedAt: new Date("2026-11-20T00:00:00.000Z"),
    });
  }
}

describe("Member restore plan capacity & AccountMembership RBAC", () => {
  beforeEach(() => {
    state.accountStatus = "ACTIVE";
    state.maxMembers = 150;
    state.advisoryLocks = [];
    state.lockChain = Promise.resolve();
    state.beforeCountHook = null;
    state.memberships.clear();
    state.memberships.set("owner-1", { role: "OWNER", gymId: null, isActive: true });
    state.memberships.set("admin-1", { role: "ADMIN", gymId: null, isActive: true });
    state.memberships.set("manager-1", { role: "MANAGER", gymId: GYM_ID, isActive: true });
    state.memberships.set("staff-1", { role: "STAFF", gymId: GYM_ID, isActive: true });

    state.session = {
      user: {
        id: "owner-1",
        role: "SUB_ADMIN", // Verify AccountMembership OWNER overrides legacy User.role
        isSuperAdmin: false,
        mustChangePassword: false,
      },
      expires: "2099-01-01",
    } as Session;
  });

  const makeReq = () =>
    new NextRequest("https://app.gymos.in/api/restore/member/mem-del-1", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gym-id": GYM_ID },
      body: "{}",
    });

  it("a. restores a deleted member when active count is below maxMembers without double-counting the deleted row", async () => {
    seedMembers(149, 1);

    const res = await restoreEntityHandler(makeReq(), "member", "mem-del-1");
    expect(res.status).toBe(200);
    expect(state.members.get("mem-del-1")?.deletedAt).toBeNull();
    expect(state.advisoryLocks).toContain(`saas_limit:${ACC_ID}:members`);
  });

  it("b. rejects member restore with 409 PLAN_LIMIT_EXCEEDED when active members are already at cap", async () => {
    seedMembers(150, 1);

    const res = await restoreEntityHandler(makeReq(), "member", "mem-del-1");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("PLAN_LIMIT_EXCEEDED");
    expect(state.members.get("mem-del-1")?.deletedAt).not.toBeNull();
  });

  it("c. serializes concurrent admission and restore on the account advisory lock without exceeding cap", async () => {
    seedMembers(149, 1);

    const runAdmit = () =>
      (prisma as unknown as PrismaClient).$transaction(async (tx) => {
        await assertAccountPlanLimitInTx({
          tx,
          gymId: GYM_ID,
          target: "members",
        });
        state.members.set("mem-new-concurrent", {
          id: "mem-new-concurrent",
          gymId: GYM_ID,
          deletedAt: null,
        });
        return "ADMITTED";
      });

    const results = await Promise.allSettled([
      runAdmit(),
      restoreEntityHandler(makeReq(), "member", "mem-del-1"),
    ]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("fulfilled");
    if (results[1].status === "fulfilled") {
      expect(results[1].value.status).toBe(409);
    }

    const activeCount = [...state.members.values()].filter((m) => m.deletedAt === null).length;
    expect(activeCount).toBe(150);
  });

  it("d. denies non-owner/non-admin users (even with legacy ADMIN session role) while allowing AccountMembership ADMIN", async () => {
    seedMembers(10, 1);

    // MANAGER with legacy role ADMIN must be denied (AccountMembership takes precedence)
    state.session = {
      user: {
        id: "manager-1",
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
      expires: "2099-01-01",
    } as Session;
    expect((await restoreEntityHandler(makeReq(), "member", "mem-del-1")).status).toBe(403);

    // STAFF denied
    state.session = {
      user: {
        id: "staff-1",
        role: "SUB_ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
      expires: "2099-01-01",
    } as Session;
    expect((await restoreEntityHandler(makeReq(), "member", "mem-del-1")).status).toBe(403);

    // AccountMembership ADMIN allowed even if legacy User.role is SUB_ADMIN
    state.session = {
      user: {
        id: "admin-1",
        role: "SUB_ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
      expires: "2099-01-01",
    } as Session;
    expect((await restoreEntityHandler(makeReq(), "member", "mem-del-1")).status).toBe(200);
    expect(SaasSubscriptionError).toBeDefined();
  });
});
