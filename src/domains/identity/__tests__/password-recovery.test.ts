import { NextRequest } from "next/server";
import {
  completePasswordResetHandler,
  hashRecoveryToken,
  issueAdminRecoveryHandler,
  requestPasswordResetHandler,
} from "../handlers/password-reset";

type StoredToken = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
};

type StoredUser = {
  id: string;
  contactNumber: string;
  name: string;
  isActive: boolean;
  passwordHash: string | null;
  mustChangePassword: boolean;
  lastPasswordChange: Date | null;
};

const users = new Map<string, StoredUser>();
const tokens: StoredToken[] = [];
const auditLogs: Array<Record<string, unknown>> = [];

let mockSession: { user?: { id: string; role: string; isSuperAdmin?: boolean; mustChangePassword?: boolean } } | null = null;
let mockAccountId: string | null = "acc-1";
let mockUserInAccount = true;
let mockAccountMemberRole: string | null = null;

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => mockSession),
}));

jest.mock("@/lib/account-user-scope", () => ({
  resolveAccountIdForRequest: jest.fn(async () => mockAccountId),
  userBelongsToAccount: jest.fn(async () => mockUserInAccount),
}));

jest.mock("@/lib/account-scope", () => ({
  getAccountMemberRole: jest.fn(async () => mockAccountMemberRole),
}));

jest.mock("@/lib/auth/provision-owner", () => ({
  findUserByLoginIdentifier: jest.fn(async (id: string) => {
    for (const u of users.values()) {
      if (u.contactNumber === id) return u;
    }
    return null;
  }),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return users.get(where.id) ?? null;
      }),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredUser>;
        }) => {
          const u = users.get(where.id);
          if (!u) throw new Error("User not found");
          Object.assign(u, data);
          return u;
        },
      ),
    },
  passwordResetToken: {
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id?: string; userId?: string; usedAt: null; expiresAt?: { gt: Date } };
        data: { usedAt: Date };
      }) => {
        let count = 0;
        for (const t of tokens) {
          const matchesId = where.id === undefined || t.id === where.id;
          const matchesUser = where.userId === undefined || t.userId === where.userId;
          const matchesUnused = t.usedAt === null;
          const matchesExpiry =
            !where.expiresAt?.gt || t.expiresAt.getTime() > where.expiresAt.gt.getTime();
          if (matchesId && matchesUser && matchesUnused && matchesExpiry) {
            t.usedAt = data.usedAt;
            count += 1;
          }
        }
        return { count };
      },
    ),
    create: jest.fn(
      async ({ data }: { data: Omit<StoredToken, "id" | "usedAt"> }) => {
        const created: StoredToken = {
          id: `tok-${tokens.length + 1}`,
          usedAt: null,
          ...data,
        };
        tokens.push(created);
        return created;
      },
    ),
    findFirst: jest.fn(
      async ({
        where,
      }: {
        where: { tokenHash: string; usedAt: null; expiresAt: { gt: Date } };
      }) => {
        return (
          tokens.find(
            (t) =>
              t.tokenHash === where.tokenHash &&
              t.usedAt === null &&
              t.expiresAt.getTime() > where.expiresAt.gt.getTime(),
          ) ?? null
        );
      },
    ),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: { usedAt: Date } }) => {
        const row = tokens.find((t) => t.id === where.id);
        if (row) row.usedAt = data.usedAt;
        return row;
      },
    ),
  },
  auditLog: {
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      auditLogs.push(data);
      return data;
    }),
  },
  $transaction: jest.fn(async (arg: unknown) => {
    if (typeof arg === "function") {
      const txClient = jest.requireMock("@/lib/prisma").prisma;
      return arg(txClient);
    }
    return Promise.all(arg as Array<Promise<unknown>>);
  }),
  },
}));

function makeJsonReq(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Email-free password recovery", () => {
  beforeEach(() => {
    users.clear();
    tokens.length = 0;
    auditLogs.length = 0;
    mockSession = { user: { id: "admin-1", role: "ADMIN" } };
    mockAccountId = "acc-1";
    mockUserInAccount = true;

    users.set("admin-1", {
      id: "admin-1",
      contactNumber: "9000000001",
      name: "Owner",
      isActive: true,
      passwordHash: "hash-admin",
      mustChangePassword: false,
      lastPasswordChange: null,
    });
    users.set("staff-1", {
      id: "staff-1",
      contactNumber: "9000000002",
      name: "Staff Member",
      isActive: true,
      passwordHash: "old-hash",
      mustChangePassword: false,
      lastPasswordChange: null,
    });
  });

  it("does not expose reset tokens or URLs on public password recovery requests", async () => {
    const req = makeJsonReq("http://localhost:3000/api/auth/password-reset", "POST", {
      contactNumber: "9000000002",
    });
    const res = await requestPasswordResetHandler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.resetUrl).toBeUndefined();
    expect(tokens).toHaveLength(0);
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].action).toBe("password_recovery_requested");
  });

  it("allows account admin to issue single-use hashed recovery link with audit log and zero password exposure", async () => {
    const req = makeJsonReq("http://localhost:3000/api/auth/admin-recovery", "POST", {
      targetUserId: "staff-1",
    });
    const res = await issueAdminRecoveryHandler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.recoveryPath).toMatch(/^\/reset-password\?token=[a-f0-9]{64}$/);
    expect(json.password).toBeUndefined();
    expect(json.temporaryPassword).toBeUndefined();

    const rawToken = String(json.recoveryPath).split("token=")[1];
    expect(tokens).toHaveLength(1);
    expect(tokens[0].tokenHash).toBe(hashRecoveryToken(rawToken));
    expect(tokens[0].tokenHash).not.toBe(rawToken);

    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].action).toBe("admin_password_recovery_issued");
    expect(auditLogs[0].entityId).toBe("staff-1");

    // Redeem the token
    const redeemReq = makeJsonReq("http://localhost:3000/api/auth/password-reset", "PUT", {
      token: rawToken,
      password: "NewStrongPassword123!",
    });
    const redeemRes = await completePasswordResetHandler(redeemReq);
    expect(redeemRes.status).toBe(200);
    expect(users.get("staff-1")?.passwordHash).not.toBe("old-hash");
    expect(users.get("staff-1")?.mustChangePassword).toBe(false);
    expect(tokens[0].usedAt).not.toBeNull();
    expect(auditLogs[1].action).toBe("password_reset_completed");

    // Reuse must fail
    const reuseRes = await completePasswordResetHandler(
      makeJsonReq("http://localhost:3000/api/auth/password-reset", "PUT", {
        token: rawToken,
        password: "AnotherPassword123!",
      }),
    );
    expect(reuseRes.status).toBe(400);
  });

  it("denies admin recovery for users outside the admin account or non-admins", async () => {
    mockUserInAccount = false;
    const crossTenantRes = await issueAdminRecoveryHandler(
      makeJsonReq("http://localhost:3000/api/auth/admin-recovery", "POST", {
        targetUserId: "staff-1",
      }),
    );
    expect(crossTenantRes.status).toBe(404);

    mockUserInAccount = true;
    mockSession = { user: { id: "staff-1", role: "SUB_ADMIN" } };
    const nonAdminRes = await issueAdminRecoveryHandler(
      makeJsonReq("http://localhost:3000/api/auth/admin-recovery", "POST", {
        targetUserId: "admin-1",
      }),
    );
    expect(nonAdminRes.status).toBe(403);
  });

  it("prevents concurrent double-redemption of the same recovery token", async () => {
    const issueRes = await issueAdminRecoveryHandler(
      makeJsonReq("http://localhost:3000/api/auth/admin-recovery", "POST", {
        targetUserId: "staff-1",
      }),
    );
    const { recoveryPath } = await issueRes.json();
    const rawToken = String(recoveryPath).split("token=")[1];

    const [r1, r2] = await Promise.all([
      completePasswordResetHandler(
        makeJsonReq("http://localhost:3000/api/auth/password-reset", "PUT", {
          token: rawToken,
          password: "FirstPassword123!",
        }),
      ),
      completePasswordResetHandler(
        makeJsonReq("http://localhost:3000/api/auth/password-reset", "PUT", {
          token: rawToken,
          password: "SecondPassword123!",
        }),
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 400]);
  });
});
