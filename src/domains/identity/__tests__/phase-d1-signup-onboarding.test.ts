import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import {
  buildAutoGymSlugBase,
  RESERVED_GYM_SLUGS,
  validateExplicitGymSlug,
} from "@/lib/tenancy/slug-validation";
import {
  DEFAULT_SAAS_PLANS,
  INTERNAL_TRIAL_PLAN,
  seedGymosCatalog,
  TRIAL_PRO_48H_SLUG,
} from "../../../../prisma/seed-gymos";

type StoredAccount = Record<string, unknown> & { id: string; name: string };
type StoredGym = Record<string, unknown> & {
  id: string;
  accountId: string;
  name: string;
  slug: string;
  publicBookSlug: string;
};
type StoredSub = Record<string, unknown> & { id: string; accountId: string; status: string };
type StoredUser = Record<string, unknown> & {
  id: string;
  email: string;
  contactNumber: string;
  accountId: string;
  isActive: boolean;
  role: string;
  mustChangePassword: boolean;
  isSuperAdmin: boolean;
};
type StoredMembership = {
  id: string;
  userId: string;
  accountId: string;
  gymId: string | null;
  role: string;
  isActive: boolean;
};
type StoredAuthProvider = {
  id: string;
  userId: string;
  provider: string;
  providerUserId: string;
};

const mockState = {
  accounts: [] as StoredAccount[],
  gyms: [] as StoredGym[],
  subs: [] as StoredSub[],
  users: [] as StoredUser[],
  memberships: [] as StoredMembership[],
  authProviders: [] as StoredAuthProvider[],
  plans: new Map<string, Record<string, unknown>>(),
  pgClockNow: new Date("2026-11-26T10:00:00.000Z"),
  failOnUserCreate: false,
  simulateRaceSlugP2002Once: false,
  omitClockRow: false,
  turnstileResult: { ok: true, code: "OK" as const },
  session: null as null | {
    user: { id: string; role: string; isSuperAdmin: boolean; mustChangePassword: boolean };
  },
};

const mockVerifyTurnstileToken = jest.fn(async () => mockState.turnstileResult);

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => mockState.session),
}));

jest.mock("@/lib/security/turnstile", () => {
  const actual = jest.requireActual("@/lib/security/turnstile");
  return {
    ...actual,
    verifyTurnstileToken: (...args: unknown[]) =>
      mockVerifyTurnstileToken(...(args as [])),
  };
});

function makeP2002(target: string[]): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
    meta: { target },
  });
}

function buildTxClient(snapshot: {
  accounts: StoredAccount[];
  gyms: StoredGym[];
  subs: StoredSub[];
  users: StoredUser[];
  memberships: StoredMembership[];
}) {
  return {
    saasPlan: {
      findUnique: jest.fn(async ({ where }: { where: { slug: string } }) => {
        return mockState.plans.get(where.slug) ?? null;
      }),
    },
    $queryRaw: jest.fn(async () => {
      if (mockState.omitClockRow) return [];
      const started = new Date(mockState.pgClockNow);
      const expires = new Date(started.getTime() + 48 * 60 * 60 * 1000);
      return [{ trialStartedAt: started, trialExpiresAt: expires }];
    }),
    gym: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { OR: Array<{ slug?: string; publicBookSlug?: string }> };
        }) => {
          for (const g of snapshot.gyms) {
            for (const cond of where.OR) {
              if (cond.slug && g.slug === cond.slug) return { id: g.id };
              if (cond.publicBookSlug && g.publicBookSlug === cond.publicBookSlug) {
                return { id: g.id };
              }
            }
          }
          return null;
        },
      ),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (mockState.simulateRaceSlugP2002Once) {
          mockState.simulateRaceSlugP2002Once = false;
          throw makeP2002(["slug"]);
        }
        const slug = String(data.slug);
        const publicBookSlug = String(data.publicBookSlug ?? slug);
        if (snapshot.gyms.some((g) => g.slug === slug || g.publicBookSlug === publicBookSlug)) {
          throw makeP2002(["slug"]);
        }
        const gym: StoredGym = {
          id: `gym-${snapshot.gyms.length + 1}`,
          accountId: String(data.accountId),
          name: String(data.name),
          ...data,
          slug,
          publicBookSlug,
        };
        snapshot.gyms.push(gym);
        return gym;
      }),
    },
    account: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const account: StoredAccount = {
          id: `acc-${snapshot.accounts.length + 1}`,
          name: String(data.name),
          ...data,
        };
        snapshot.accounts.push(account);
        return account;
      }),
    },
    saasSubscription: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const sub: StoredSub = {
          id: `sub-${snapshot.subs.length + 1}`,
          accountId: String(data.accountId),
          status: String(data.status),
          ...data,
        };
        snapshot.subs.push(sub);
        return sub;
      }),
    },
    user: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (mockState.failOnUserCreate) {
          throw new Error("Simulated DB failure on user create");
        }
        const email = String(data.email);
        const contactNumber = String(data.contactNumber);
        if (snapshot.users.some((u) => u.email === email || u.contactNumber === contactNumber)) {
          throw makeP2002(["email"]);
        }
        const userId = `usr-${snapshot.users.length + 1}`;
        const user: StoredUser = {
          id: userId,
          email,
          contactNumber,
          accountId: String(data.accountId),
          isActive: data.isActive !== false,
          role: String(data.role ?? "ADMIN"),
          mustChangePassword: data.mustChangePassword === true,
          isSuperAdmin: data.isSuperAdmin === true,
          ...data,
        };
        snapshot.users.push(user);

        const nested = data.AccountMembership as
          | { create?: { accountId: string; gymId: string | null; role: string; isActive: boolean } }
          | undefined;
        if (nested?.create) {
          snapshot.memberships.push({
            id: `mem-${snapshot.memberships.length + 1}`,
            userId,
            accountId: nested.create.accountId,
            gymId: nested.create.gymId ?? null,
            role: nested.create.role,
            isActive: nested.create.isActive,
          });
        }
        return user;
      }),
    },
  };
}

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { OR: Array<{ email?: string; contactNumber?: string }> };
        }) => {
          for (const u of mockState.users) {
            for (const c of where.OR) {
              if (c.email && u.email === c.email) return u;
              if (c.contactNumber && u.contactNumber === c.contactNumber) {
                return u;
              }
            }
          }
          return null;
        },
      ),
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; email?: string } }) => {
          if (where.id) {
            return mockState.users.find((u) => u.id === where.id) ?? null;
          }
          if (where.email) {
            return mockState.users.find((u) => u.email === where.email) ?? null;
          }
          return null;
        },
      ),
    },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return mockState.accounts.find((a) => a.id === where.id) ?? null;
      }),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        return mockState.memberships
          .filter((m) => m.userId === where.userId)
          .map((m) => ({
            ...m,
            Account: mockState.accounts.find((a) => a.id === m.accountId) ?? {
              id: m.accountId,
              name: "Account",
            },
          }));
      }),
      findFirst: jest.fn(
        async ({ where }: { where: { userId: string; accountId: string } }) => {
          return (
            mockState.memberships.find(
              (m) => m.userId === where.userId && m.accountId === where.accountId,
            ) ?? null
          );
        },
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_accountId: { userId: string; accountId: string } };
        }) => {
          return (
            mockState.memberships.find(
              (m) =>
                m.userId === where.userId_accountId.userId &&
                m.accountId === where.userId_accountId.accountId,
            ) ?? null
          );
        },
      ),
    },
    gym: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return mockState.gyms.find((g) => g.id === where.id) ?? null;
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
        return mockState.gyms.find((g) => g.id === where.id) ?? null;
      }),
      findMany: jest.fn(
        async ({ where }: { where: { accountId: string; id?: string } }) => {
          return mockState.gyms.filter(
            (g) => g.accountId === where.accountId && (!where.id || g.id === where.id),
          );
        },
      ),
    },
    userAuthProvider: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { provider_providerUserId: { provider: string; providerUserId: string } };
        }) => {
          const hit = mockState.authProviders.find(
            (p) =>
              p.provider === where.provider_providerUserId.provider &&
              p.providerUserId === where.provider_providerUserId.providerUserId,
          );
          if (!hit) return null;
          const user = mockState.users.find((u) => u.id === hit.userId);
          return user ? { ...hit, User: user } : null;
        },
      ),
      upsert: jest.fn(
        async ({
          where,
          create,
        }: {
          where: { provider_providerUserId: { provider: string; providerUserId: string } };
          create: { userId: string; provider: string; providerUserId: string };
        }) => {
          const existing = mockState.authProviders.find(
            (p) =>
              p.provider === where.provider_providerUserId.provider &&
              p.providerUserId === where.provider_providerUserId.providerUserId,
          );
          if (existing) {
            existing.userId = create.userId;
            return existing;
          }
          const created: StoredAuthProvider = {
            id: `oap-${mockState.authProviders.length + 1}`,
            ...create,
          };
          mockState.authProviders.push(created);
          return created;
        },
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: { userId: string; provider: string; providerUserId: string };
        }) => {
          const created: StoredAuthProvider = {
            id: `oap-${mockState.authProviders.length + 1}`,
            ...data,
          };
          mockState.authProviders.push(created);
          return created;
        },
      ),
    },
    $transaction: jest.fn(async (fn: (tx: ReturnType<typeof buildTxClient>) => Promise<unknown>) => {
      const snapshot = {
        accounts: [...mockState.accounts],
        gyms: [...mockState.gyms],
        subs: [...mockState.subs],
        users: [...mockState.users],
        memberships: [...mockState.memberships],
      };
      const tx = buildTxClient(snapshot);
      const res = await fn(tx);
      mockState.accounts = snapshot.accounts;
      mockState.gyms = snapshot.gyms;
      mockState.subs = snapshot.subs;
      mockState.users = snapshot.users;
      mockState.memberships = snapshot.memberships;
      return res;
    }),
  },
}));

import { signupHandler } from "../handlers/signup";
import {
  OwnerProvisioningError,
  provisionOwnerAccountWithWorkspace,
} from "@/lib/auth/provision-owner";
import { resolveOAuthUser } from "@/lib/auth/oauth-users";
import {
  getEffectiveRoleForGym,
  listAccountsForUser,
} from "@/lib/account-scope";
import {
  listGymsForUser,
  resolveGymIdForUser,
  userCanAccessGym,
} from "@/lib/gym-scope";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

function makeSignupRequest(body: Record<string, unknown>, headers?: Record<string, string>) {
  return new NextRequest("https://app.gymos.in/api/auth/signup", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "app.gymos.in",
      "x-forwarded-for": "198.51.100.42",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function seedPlansMap() {
  mockState.plans.clear();
  for (const plan of DEFAULT_SAAS_PLANS) {
    mockState.plans.set(plan.slug, {
      id: `plan-${plan.slug}`,
      ...plan,
      isActive: true,
    });
  }
  mockState.plans.set(INTERNAL_TRIAL_PLAN.slug, {
    id: `plan-${INTERNAL_TRIAL_PLAN.slug}`,
    ...INTERNAL_TRIAL_PLAN,
  });
}

describe("Phase D1: owner signup onboarding, slug safety, OAuth compatibility, OWNER isolation, and 48h trial", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.ENABLE_PUBLIC_SIGNUP = "true";
    process.env.ENABLE_PUBLIC_DEMO = "false";
    mockState.accounts = [];
    mockState.gyms = [];
    mockState.subs = [];
    mockState.users = [];
    mockState.memberships = [];
    mockState.authProviders = [];
    mockState.session = null;
    mockState.failOnUserCreate = false;
    mockState.simulateRaceSlugP2002Once = false;
    mockState.omitClockRow = false;
    mockState.turnstileResult = { ok: true, code: "OK" };
    seedPlansMap();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("seeds trial-pro-48h idempotently as internal-only non-billable plan excluded from public catalog and MRR", async () => {
    const storedPlans = new Map<string, Record<string, unknown>>();
    const storedPerms = new Map<string, Record<string, unknown>>();

    const fakeSeedPrisma = {
      saasPlan: {
        upsert: jest.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { slug: string };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            const next = storedPlans.has(where.slug)
              ? { ...storedPlans.get(where.slug), ...update }
              : { id: `seed-${where.slug}`, ...create };
            storedPlans.set(where.slug, next);
            return next;
          },
        ),
      },
      rbacRolePermission: {
        upsert: jest.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { role_permission: { role: string; permission: string } };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            const key = `${where.role_permission.role}:${where.role_permission.permission}`;
            const next = storedPerms.has(key)
              ? { ...storedPerms.get(key), ...update }
              : create;
            storedPerms.set(key, next);
            return next;
          },
        ),
      },
    };

    await seedGymosCatalog(fakeSeedPrisma as never);
    await seedGymosCatalog(fakeSeedPrisma as never);

    expect(storedPlans.size).toBe(DEFAULT_SAAS_PLANS.length + 1);
    const trial = storedPlans.get(TRIAL_PRO_48H_SLUG);
    expect(trial).toMatchObject({
      slug: "trial-pro-48h",
      priceInr: 0,
      billingCycleDays: 2,
      maxLocations: 1,
      maxMembers: 10,
      isActive: false,
      features: ["1 Gym Location", "Up to 10 Members", "QR Attendance & Receipts", "Full Audit Logs", "WhatsApp QR connection"],
    });

    const publicCatalog = [...storedPlans.values()].filter((p) => p.isActive === true);
    expect(publicCatalog.map((p) => p.slug)).not.toContain("trial-pro-48h");
    expect(trial?.priceInr).toBe(0);
  });

  it("blocks public signup when ENABLE_PUBLIC_SIGNUP=false", async () => {
    process.env.ENABLE_PUBLIC_SIGNUP = "false";

    const res = await signupHandler(
      makeSignupRequest({
        name: "Owner",
        gymName: "Iron Peak",
        email: "owner@ironpeak.in",
        password: "Password123!",
        turnstileToken: "valid-token",
      }),
    );

    expect(res.status).toBe(403);
    expect(mockState.accounts).toHaveLength(0);
    expect(mockVerifyTurnstileToken).not.toHaveBeenCalled();
  });

  it("returns 503 when durable replay store is unavailable or Turnstile fails closed", async () => {
    mockState.turnstileResult = { ok: false, code: "REPLAY_STORE_UNAVAILABLE" as never };

    const unavailableRes = await signupHandler(
      makeSignupRequest({
        name: "Owner",
        gymName: "Iron Peak",
        email: "owner@ironpeak.in",
        password: "Password123!",
        turnstileToken: "some-token",
        acceptedTerms: true,
      }),
    );
    expect(unavailableRes.status).toBe(503);
    expect(mockState.accounts).toHaveLength(0);

    mockState.turnstileResult = { ok: false, code: "VERIFICATION_FAILED" as never };
    const failedRes = await signupHandler(
      makeSignupRequest({
        name: "Owner",
        gymName: "Iron Peak",
        email: "owner@ironpeak.in",
        password: "Password123!",
        turnstileToken: "bad-token",
        acceptedTerms: true,
      }),
    );
    expect(failedRes.status).toBe(403);
    expect(mockState.accounts).toHaveLength(0);
  });

  it("rejects missing or false acceptedTerms on server-side signup", async () => {
    const missingTerms = await signupHandler(
      makeSignupRequest({
        name: "Owner",
        gymName: "Iron Peak",
        email: "noterms@ironpeak.in",
        password: "Password123!",
        turnstileToken: "valid-token",
      }),
    );
    expect(missingTerms.status).toBe(400);

    const falseTerms = await signupHandler(
      makeSignupRequest({
        name: "Owner",
        gymName: "Iron Peak",
        email: "noterms@ironpeak.in",
        password: "Password123!",
        turnstileToken: "valid-token",
        acceptedTerms: false,
      }),
    );
    expect(falseTerms.status).toBe(400);
    expect(mockState.accounts).toHaveLength(0);
    expect(mockVerifyTurnstileToken).not.toHaveBeenCalled();
  });

  it("rejects client-injected privilege, tenant, billing, trial, or turnstileVerified fields", async () => {
    const forbiddenCases: Array<Record<string, unknown>> = [
      { accountId: "acc-hijack" },
      { gymId: "gym-hijack" },
      { userId: "usr-hijack" },
      { role: "SUPER_ADMIN" },
      { isSuperAdmin: true },
      { planId: "plan-pro-monthly" },
      { price: 0 },
      { trialExpiresAt: "2099-01-01T00:00:00.000Z" },
      { turnstileVerified: true },
    ];

    for (const extra of forbiddenCases) {
      const res = await signupHandler(
        makeSignupRequest({
          name: "Owner",
          gymName: "Iron Peak",
          email: "owner@ironpeak.in",
          password: "Password123!",
          turnstileToken: "valid-token",
          acceptedTerms: true,
          ...extra,
        }),
      );
      expect(res.status).toBe(400);
    }

    expect(mockState.accounts).toHaveLength(0);
    expect(mockVerifyTurnstileToken).not.toHaveBeenCalled();
  });

  it("validates reserved and invalid workspace slugs cleanly", async () => {
    for (const reserved of [
      "api",
      "dashboard",
      "login",
      "signup",
      "demo",
      "super-admin",
      "settings",
      "book",
      "member",
      "g",
      "onboarding",
    ]) {
      expect(RESERVED_GYM_SLUGS.has(reserved)).toBe(true);
      expect(validateExplicitGymSlug(reserved).ok).toBe(false);
    }

    expect(validateExplicitGymSlug("ab").ok).toBe(false);
    expect(validateExplicitGymSlug("-bad-slug").ok).toBe(false);
    expect(validateExplicitGymSlug("bad--slug").ok).toBe(false);
    expect(validateExplicitGymSlug("good-gym-01")).toEqual({
      ok: true,
      slug: "good-gym-01",
    });

    expect(buildAutoGymSlugBase("  Dashboard  ")).toBe("dashboard-gym");
    expect(buildAutoGymSlugBase("Iron & Peak Fitness")).toBe("iron-peak-fitness");
  });

  it("provisions isolated Account, Gym, User, OWNER AccountMembership, and 48h TRIAL SaasSubscription on valid signup", async () => {
    const res = await signupHandler(
      makeSignupRequest({
        name: "  Aarav Mehta  ",
        gymName: "  Iron   Peak   Gym  ",
        email: "Aarav@IronPeak.IN ",
        password: "StrongPassword123!",
        turnstileToken: "cf-turnstile-token",
        acceptedTerms: true,
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      slug: "iron-peak-gym",
      trialExpiresAt: "2026-11-28T10:00:00.000Z",
    });
    expect(mockState.users[0]).toMatchObject({
      termsVersion: "2026-11-26",
      privacyVersion: "2026-11-26",
    });
    expect(mockState.users[0].termsAcceptedAt).toBeInstanceOf(Date);

    expect(mockState.accounts[0]).toMatchObject({
      name: "Iron Peak Gym",
      plan: "FREE",
      status: "TRIAL",
    });
    const started = mockState.accounts[0].trialStartedAt as Date;
    const expires = mockState.accounts[0].trialExpiresAt as Date;
    expect(expires.getTime() - started.getTime()).toBe(48 * 60 * 60 * 1000);

    expect(mockState.subs[0]).toMatchObject({
      accountId: mockState.accounts[0].id,
      planId: "plan-trial-pro-48h",
      status: "TRIAL",
      currentPeriodStart: started,
      currentPeriodEnd: expires,
    });
    expect(mockState.subs.some((s) => s.status === "ACTIVE")).toBe(false);
  });

  it("authorizes newly provisioned OWNER across their workspace and denies cross-tenant access via Phase C guards", async () => {
    const wsA = await provisionOwnerAccountWithWorkspace({
      email: "owner-a@gym.in",
      name: "Owner A",
      password: "Password123!",
      gymName: "Gym Alpha",
      slug: "gym-alpha",
    });
    const wsB = await provisionOwnerAccountWithWorkspace({
      email: "owner-b@gym.in",
      name: "Owner B",
      password: "Password123!",
      gymName: "Gym Beta",
      slug: "gym-beta",
    });

    // Account & Gym resolution with gymId = null OWNER membership
    const accountsA = await listAccountsForUser(wsA.user.id);
    expect(accountsA).toEqual([
      { id: wsA.account.id, name: "Gym Alpha", role: "OWNER" },
    ]);

    const gymsA = await listGymsForUser(wsA.user.id);
    expect(gymsA.map((g) => g.id)).toEqual([wsA.gym.id]);

    expect(await resolveGymIdForUser(wsA.user.id, null)).toBe(wsA.gym.id);
    expect(await getEffectiveRoleForGym(wsA.user.id, wsA.gym.id)).toBe("OWNER");
    expect(await userCanAccessGym(wsA.user.id, wsA.gym.id)).toBe(true);
    expect(await userCanAccessGym(wsA.user.id, wsB.gym.id)).toBe(false);

    mockState.session = {
      user: {
        id: wsA.user.id,
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
      },
    };

    const ownCtx = await requireAuthorizedGymContext(
      new NextRequest("https://app.gymos.in/api/members"),
      { adminOnly: true, permission: "canEditMembers" },
    );
    expect("gymId" in ownCtx ? ownCtx.gymId : null).toBe(wsA.gym.id);
    expect("accountMemberRole" in ownCtx ? ownCtx.accountMemberRole : null).toBe("OWNER");

    // Cross-tenant explicit gymId spoof must fail with 403
    const spoofCtx = await requireAuthorizedGymContext(
      new NextRequest(`https://app.gymos.in/api/members?gymId=${wsB.gym.id}`),
      { adminOnly: true },
    );
    expect("status" in spoofCtx ? spoofCtx.status : 200).toBe(403);
  });

  it("preserves existing OAuth login and email linking while blocking fabricated OAuth workspaces for new users", async () => {
    const existingOwner = await provisionOwnerAccountWithWorkspace({
      email: "existing@gymos.in",
      name: "Existing Owner",
      password: "Password123!",
      gymName: "Existing Gym",
      slug: "existing-gym",
    });

    // 1. Existing email user signing in with Google links provider without duplicating Account/User/Gym
    const linked = await resolveOAuthUser({
      provider: "google",
      providerUserId: "google-sub-1",
      email: "EXISTING@GYMOS.IN",
      name: "Existing Owner",
    });
    expect(linked.id).toBe(existingOwner.user.id);
    expect(mockState.accounts).toHaveLength(1);
    expect(mockState.users).toHaveLength(1);
    expect(mockState.authProviders).toHaveLength(1);

    // 2. Subsequent OAuth login works even if ENABLE_PUBLIC_SIGNUP is disabled
    process.env.ENABLE_PUBLIC_SIGNUP = "false";
    const repeatOAuth = await resolveOAuthUser({
      provider: "google",
      providerUserId: "google-sub-1",
      email: "existing@gymos.in",
      name: "Existing Owner",
    });
    expect(repeatOAuth.id).toBe(existingOwner.user.id);

    // 3. Brand-new OAuth signup when disabled fails
    await expect(
      resolveOAuthUser({
        provider: "google",
        providerUserId: "google-sub-new-1",
        email: "new1@example.com",
        name: "New One",
      }),
    ).rejects.toThrow("Public signup is disabled until security verification is complete");

    // 4. Brand-new OAuth signup when enabled without gymName fails without creating partial rows
    process.env.ENABLE_PUBLIC_SIGNUP = "true";
    await expect(
      resolveOAuthUser({
        provider: "google",
        providerUserId: "google-sub-new-2",
        email: "new2@example.com",
        name: "New Two",
      }),
    ).rejects.toThrow("OAuth signup requires gym workspace onboarding details");

    expect(mockState.accounts).toHaveLength(1);
    expect(mockState.gyms).toHaveLength(1);
    expect(mockState.users).toHaveLength(1);
  });

  it("rolls back completely when provisioning fails mid-transaction", async () => {
    mockState.failOnUserCreate = true;

    await expect(
      provisionOwnerAccountWithWorkspace({
        email: "rollback@test.local",
        name: "Rollback Owner",
        password: "Password123!",
        gymName: "Rollback Gym",
      }),
    ).rejects.toThrow("Simulated DB failure on user create");

    expect(mockState.accounts).toHaveLength(0);
    expect(mockState.gyms).toHaveLength(0);
    expect(mockState.subs).toHaveLength(0);
    expect(mockState.users).toHaveLength(0);
  });

  it("handles duplicate explicit slug with 409 and concurrent auto-slug race with suffix retry", async () => {
    const first = await signupHandler(
      makeSignupRequest({
        name: "Owner One",
        gymName: "Apex Club",
        slug: "apex-club",
        email: "one@apex.in",
        password: "Password123!",
        turnstileToken: "token-1",
        acceptedTerms: true,
      }),
    );
    expect(first.status).toBe(201);

    const dupExplicit = await signupHandler(
      makeSignupRequest({
        name: "Owner Two",
        gymName: "Apex Club Two",
        slug: "apex-club",
        email: "two@apex.in",
        password: "Password123!",
        turnstileToken: "token-2",
        acceptedTerms: true,
      }),
    );
    expect(dupExplicit.status).toBe(409);

    mockState.simulateRaceSlugP2002Once = true;
    const autoRace = await signupHandler(
      makeSignupRequest({
        name: "Owner Three",
        gymName: "Apex Club",
        email: "three@apex.in",
        password: "Password123!",
        turnstileToken: "token-3",
        acceptedTerms: true,
      }),
    );
    expect(autoRace.status).toBe(201);
    const raceBody = await autoRace.json();
    expect(raceBody.slug).toMatch(/^apex-club-[a-f0-9]+$/);
  });

  it("fails loudly if PostgreSQL server clock query returns empty", async () => {
    mockState.omitClockRow = true;

    await expect(
      provisionOwnerAccountWithWorkspace({
        email: "noclock@test.local",
        name: "Clock Test",
        password: "Password123!",
        gymName: "Clock Gym",
      }),
    ).rejects.toMatchObject({
      name: "OwnerProvisioningError",
      code: "SERVER_CLOCK_UNAVAILABLE",
    } satisfies Partial<OwnerProvisioningError>);
  });
});
