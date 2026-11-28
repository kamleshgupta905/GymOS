import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { RESERVED_GYM_SLUGS } from "@/lib/tenancy/slug-validation";

type StoredUser = {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "SUB_ADMIN" | "STAFF" | "MEMBER";
  accountId: string | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
};

type StoredAccount = {
  id: string;
  name: string;
  status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  isDemo: boolean;
  trialExpiresAt: Date | null;
};

type StoredGym = {
  id: string;
  accountId: string;
  name: string;
  slug: string | null;
  publicBookSlug: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  logoStorageKey: string | null;
  brandColor: string | null;
  tagline: string | null;
  isDemo: boolean;
  financialYearStart: Date | null;
  financialYearEnd: Date | null;
  currencyCode: string;
};

type StoredMembership = {
  id: string;
  userId: string;
  accountId: string;
  gymId: string | null;
  role: "OWNER" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TRAINER" | "STAFF";
  isActive: boolean;
};

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
const GYM_A1 = "33333333-3333-4333-8333-333333333331";
const GYM_A2 = "33333333-3333-4333-8333-333333333332";
const GYM_B1 = "44444444-4444-4444-8444-444444444441";

const state = {
  session: null as null | {
    user: {
      id: string;
      role: "ADMIN" | "SUB_ADMIN" | "STAFF" | "MEMBER";
      isSuperAdmin: boolean;
      mustChangePassword: boolean;
    };
  },
  users: new Map<string, StoredUser>(),
  accounts: new Map<string, StoredAccount>(),
  gyms: new Map<string, StoredGym>(),
  memberships: [] as StoredMembership[],
  settings: new Map<string, string>(),
  simulateSlugRaceOnce: false,
};

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => state.session),
}));

jest.mock("@/lib/storage/tenant-storage-service", () => ({
  resolveGymLogoSignedUrlForProfile: jest.fn(async (input: { logoStorageKey: string | null }) =>
    input.logoStorageKey ? `https://signed.example.local/${encodeURIComponent(input.logoStorageKey)}` : null,
  ),
}));

jest.mock("@/lib/storage/private-storage", () => ({
  clampSignedUrlTtl: (v: number) => v,
  getPrivateStorageAdapter: () => ({
    isConfigured: () => true,
    createSignedDownloadUrl: async (key: string) => ({
      url: `https://signed.example.local/${encodeURIComponent(key)}`,
      expiresInSeconds: 300,
    }),
  }),
}));

function buildMockPrisma() {
  const txClient = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string } }) =>
        where.id ? state.users.get(where.id) ?? null : null,
      ),
    },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.accounts.get(where.id) ?? null,
      ),
    },
    accountMembership: {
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
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { userId?: string; accountId?: string };
        }) =>
          state.memberships.find(
            (m) =>
              (where.userId === undefined || m.userId === where.userId) &&
              (where.accountId === undefined || m.accountId === where.accountId),
          ) ?? null,
      ),
      findMany: jest.fn(
        async ({ where }: { where: { userId?: string } }) =>
          state.memberships
            .filter((m) => where.userId === undefined || m.userId === where.userId)
            .map((m) => ({
              ...m,
              Account: state.accounts.get(m.accountId),
            })),
      ),
    },
    gym: {
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; slug?: string } }) => {
          let found: StoredGym | undefined;
          if (where.id) found = state.gyms.get(where.id);
          else if (where.slug) {
            found = Array.from(state.gyms.values()).find((g) => g.slug === where.slug);
          }
          if (!found) return null;
          return {
            ...found,
            Account: state.accounts.get(found.accountId),
          };
        },
      ),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: {
            id?: { not?: string } | string;
            OR?: Array<{ slug?: string; publicBookSlug?: string }>;
          };
        }) => {
          for (const g of state.gyms.values()) {
            if (typeof where.id === "string" && g.id !== where.id) continue;
            if (
              typeof where.id === "object" &&
              where.id?.not &&
              g.id === where.id.not
            ) {
              continue;
            }
            if (where.OR) {
              const matched = where.OR.some(
                (cond) =>
                  (cond.slug !== undefined && g.slug === cond.slug) ||
                  (cond.publicBookSlug !== undefined &&
                    g.publicBookSlug === cond.publicBookSlug),
              );
              if (!matched) continue;
            }
            return { ...g, Account: state.accounts.get(g.accountId) };
          }
          return null;
        },
      ),
      findMany: jest.fn(
        async ({ where }: { where: { accountId?: string; id?: string } }) =>
          Array.from(state.gyms.values()).filter(
            (g) =>
              (where.accountId === undefined || g.accountId === where.accountId) &&
              (where.id === undefined || g.id === where.id),
          ),
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredGym>;
        }) => {
          if (state.simulateSlugRaceOnce) {
            state.simulateSlugRaceOnce = false;
            throw new Prisma.PrismaClientKnownRequestError(
              "Unique constraint failed",
              { code: "P2002", clientVersion: "test", meta: { target: ["slug"] } },
            );
          }
          const existing = state.gyms.get(where.id);
          if (!existing) throw new Error("Not found");
          const updated: StoredGym = {
            ...existing,
            ...data,
          };
          state.gyms.set(where.id, updated);
          return updated;
        },
      ),
    },
    setting: {
      findMany: jest.fn(
        async ({ where }: { where: { gymId: string; key: { in: string[] } } }) =>
          where.key.in
            .map((key) => {
              const value = state.settings.get(`${where.gymId}:${key}`);
              return value !== undefined ? { gymId: where.gymId, key, value } : null;
            })
            .filter(Boolean),
      ),
      upsert: jest.fn(
        async ({
          create,
        }: {
          create: { gymId: string; key: string; value: string };
        }) => {
          state.settings.set(`${create.gymId}:${create.key}`, create.value);
          return create;
        },
      ),
    },
  };

  return {
    ...txClient,
    $transaction: jest.fn(
      async (cb: (tx: typeof txClient) => Promise<unknown>): Promise<unknown> => {
        const snapshotGyms = new Map(
          Array.from(state.gyms.entries()).map(([k, v]) => [k, { ...v }]),
        );
        const snapshotSettings = new Map(state.settings);
        try {
          return await cb(txClient);
        } catch (err) {
          state.gyms = snapshotGyms;
          state.settings = snapshotSettings;
          throw err;
        }
      },
    ),
  };
}

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return getMockPrisma();
  },
}));

let mockPrismaInstance: ReturnType<typeof buildMockPrisma> | null = null;
function getMockPrisma() {
  if (!mockPrismaInstance) {
    mockPrismaInstance = buildMockPrisma();
  }
  return mockPrismaInstance;
}

import {
  checkGymSlugAvailability,
  GymSlugError,
  updateGymSlugForOwner,
} from "@/lib/tenancy/slug-service";
import { resolveAuthorizedGymBySlug } from "@/lib/tenancy/tenant-router";
import {
  getGymProfileHandler,
  putGymProfileHandler,
} from "@/domains/tenancy/handlers/gym-profile";
import {
  getGymSlugHandler,
  patchGymSlugHandler,
} from "@/domains/tenancy/handlers/gym-slug";
import { postGymContextHandler } from "@/domains/tenancy/handlers/gym-context";

function seedFixtures() {
  state.users.clear();
  state.accounts.clear();
  state.gyms.clear();
  state.memberships = [];
  state.settings.clear();
  state.simulateSlugRaceOnce = false;
  state.session = null;

  state.accounts.set(ACCOUNT_A, {
    id: ACCOUNT_A,
    name: "Apex Fitness Group",
    status: "TRIAL",
    isDemo: false,
    trialExpiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
  });
  state.accounts.set(ACCOUNT_B, {
    id: ACCOUNT_B,
    name: "Iron Pulse Labs",
    status: "ACTIVE",
    isDemo: false,
    trialExpiresAt: null,
  });

  state.gyms.set(GYM_A1, {
    id: GYM_A1,
    accountId: ACCOUNT_A,
    name: "Apex Main",
    slug: "apex-main",
    publicBookSlug: "apex-main",
    address: "100 Main St",
    phone: "9990001111",
    email: "hello@apex.local",
    logoUrl: null,
    logoStorageKey: "accounts/a/gyms/a1/logo/mark.png",
    brandColor: "#f97316",
    tagline: "Build daily momentum",
    isDemo: false,
    financialYearStart: null,
    financialYearEnd: null,
    currencyCode: "INR",
  });
  state.gyms.set(GYM_A2, {
    id: GYM_A2,
    accountId: ACCOUNT_A,
    name: "Apex North",
    slug: "apex-north",
    publicBookSlug: "apex-north",
    address: "200 North Rd",
    phone: "9990002222",
    email: "north@apex.local",
    logoUrl: null,
    logoStorageKey: null,
    brandColor: null,
    tagline: null,
    isDemo: false,
    financialYearStart: null,
    financialYearEnd: null,
    currencyCode: "INR",
  });
  state.gyms.set(GYM_B1, {
    id: GYM_B1,
    accountId: ACCOUNT_B,
    name: "Iron Pulse",
    slug: "iron-pulse",
    publicBookSlug: "iron-pulse",
    address: "300 West Ave",
    phone: "8880001111",
    email: "team@ironpulse.local",
    logoUrl: null,
    logoStorageKey: "accounts/b/gyms/b1/logo/secret.png",
    brandColor: "#2563eb",
    tagline: null,
    isDemo: false,
    financialYearStart: null,
    financialYearEnd: null,
    currencyCode: "INR",
  });

  const addUser = (
    id: string,
    role: StoredUser["role"],
    membershipRole?: StoredMembership["role"],
    accountId: string = ACCOUNT_A,
    gymId: string | null = null,
    isSuperAdmin = false,
  ) => {
    state.users.set(id, {
      id,
      email: `${id}@test.local`,
      name: id,
      role,
      accountId: membershipRole ? null : accountId,
      isActive: true,
      isSuperAdmin,
      mustChangePassword: false,
    });
    if (membershipRole) {
      state.memberships.push({
        id: `m-${id}`,
        userId: id,
        accountId,
        gymId,
        role: membershipRole,
        isActive: true,
      });
    }
  };

  addUser("owner-a", "ADMIN", "OWNER", ACCOUNT_A, null);
  addUser("admin-a", "ADMIN", "ADMIN", ACCOUNT_A, null);
  addUser("legacy-admin-a", "ADMIN", undefined, ACCOUNT_A, null);
  addUser("manager-a1", "SUB_ADMIN", "MANAGER", ACCOUNT_A, GYM_A1);
  addUser("reception-a1", "STAFF", "RECEPTIONIST", ACCOUNT_A, GYM_A1);
  addUser("trainer-a1", "STAFF", "TRAINER", ACCOUNT_A, GYM_A1);
  addUser("staff-a1", "STAFF", "STAFF", ACCOUNT_A, GYM_A1);
  addUser("member-user", "MEMBER", undefined, ACCOUNT_A, null);
  addUser("owner-b", "ADMIN", "OWNER", ACCOUNT_B, null);
  addUser("super-admin", "ADMIN", undefined, ACCOUNT_A, null, true);
}

describe("Phase D3: Gym slugs, canonical /g/[slug] routing, and profile RBAC", () => {
  beforeEach(() => {
    seedFixtures();
  });

  describe("A. Unique gym slug system", () => {
    it("reserves all required SaaS/system route segments", () => {
      for (const reserved of [
        "api",
        "dashboard",
        "login",
        "signup",
        "register",
        "demo",
        "super-admin",
        "settings",
        "book",
        "member",
        "members",
        "g",
        "gym",
        "onboarding",
        "payments",
        "bookings",
        "assets",
      ]) {
        expect(RESERVED_GYM_SLUGS.has(reserved)).toBe(true);
      }
    });

    it("detects availability and rejects collisions with existing gyms", async () => {
      const taken = await checkGymSlugAvailability("iron-pulse", GYM_A1);
      expect(taken).toMatchObject({
        ok: true,
        available: false,
        code: "SLUG_TAKEN",
      });

      const reserved = await checkGymSlugAvailability("onboarding", GYM_A1);
      expect(reserved).toMatchObject({
        ok: false,
        available: false,
        code: "RESERVED_SLUG",
      });

      const own = await checkGymSlugAvailability("apex-main", GYM_A1);
      expect(own).toMatchObject({
        ok: true,
        available: true,
        slug: "apex-main",
      });
    });

    it("allows only verified OWNER to update slug and handles concurrent P2002 safely", async () => {
      await expect(
        updateGymSlugForOwner({
          actorUserId: "admin-a",
          gymId: GYM_A1,
          requestedSlug: "apex-renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

      await expect(
        updateGymSlugForOwner({
          actorUserId: "legacy-admin-a",
          gymId: GYM_A1,
          requestedSlug: "apex-renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

      await expect(
        updateGymSlugForOwner({
          actorUserId: "owner-a",
          gymId: GYM_A1,
          requestedSlug: "iron-pulse",
        }),
      ).rejects.toBeInstanceOf(GymSlugError);

      state.simulateSlugRaceOnce = true;
      await expect(
        updateGymSlugForOwner({
          actorUserId: "owner-a",
          gymId: GYM_A1,
          requestedSlug: "apex-race",
        }),
      ).rejects.toMatchObject({ code: "SLUG_TAKEN", statusCode: 409 });

      const updated = await updateGymSlugForOwner({
        actorUserId: "owner-a",
        gymId: GYM_A1,
        requestedSlug: "Apex-Fit-Club",
      });
      expect(updated.slug).toBe("apex-fit-club");
      expect(updated.publicBookSlug).toBe("apex-fit-club");
    });
  });

  describe("B. Canonical /g/[slug] tenant routing", () => {
    it("resolves authorized tenant slugs with signed logo and zero secret leakage", async () => {
      const ctx = await resolveAuthorizedGymBySlug({
        userId: "owner-a",
        rawSlug: "apex-main",
      });
      expect(ctx).not.toBeNull();
      expect(ctx!.gym.id).toBe(GYM_A1);
      expect(ctx!.gym.logoSignedUrl).toContain("mark.png");
      expect((ctx!.gym as Record<string, unknown>).logoStorageKey).toBeUndefined();
      expect((ctx!.gym as Record<string, unknown>).accountId).toBeUndefined();
      expect(ctx!.role).toBe("OWNER");
    });

    it("denies cross-tenant and sibling-branch users indistinguishably (returns null for 404)", async () => {
      await expect(
        resolveAuthorizedGymBySlug({ userId: "owner-b", rawSlug: "apex-main" }),
      ).resolves.toBeNull();

      await expect(
        resolveAuthorizedGymBySlug({ userId: "manager-a1", rawSlug: "apex-north" }),
      ).resolves.toBeNull();

      await expect(
        resolveAuthorizedGymBySlug({ userId: "owner-a", rawSlug: "does-not-exist" }),
      ).resolves.toBeNull();

      await expect(
        resolveAuthorizedGymBySlug({ userId: "owner-a", rawSlug: "dashboard" }),
      ).resolves.toBeNull();
    });

    it("preserves explicit Super Admin read access while preventing unauthorized gym-context switching", async () => {
      const saCtx = await resolveAuthorizedGymBySlug({
        userId: "super-admin",
        isSuperAdmin: true,
        rawSlug: "iron-pulse",
      });
      expect(saCtx).not.toBeNull();
      expect(saCtx!.gym.id).toBe(GYM_B1);
      expect(saCtx!.isSuperAdminView).toBe(true);

      const spoofRes = await postGymContextHandler(
        new Request("http://localhost/api/gym-context", { method: "POST" }),
        {
          user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
          expires: "",
        } as never,
        { gymId: GYM_B1 },
      );
      expect(spoofRes.status).toBe(403);
    });
  });

  describe("C. Gym profile & branding RBAC", () => {
    it("allows OWNER full profile + branding + slug edits without leaking accountId or logoStorageKey", async () => {
      state.session = {
        user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      };

      const getRes = await getGymProfileHandler(
        new NextRequest(`http://localhost/api/gym/profile?gymId=${GYM_A1}`),
      );
      expect(getRes.status).toBe(200);
      const getData = await getRes.json();
      expect(getData.logoSignedUrl).toContain("mark.png");
      expect(getData.hasPrivateLogo).toBe(true);
      expect(getData.accountId).toBeUndefined();
      expect(getData.logoStorageKey).toBeUndefined();
      expect(getData.permissions.canEditSlug).toBe(true);

      const putRes = await putGymProfileHandler(
        new NextRequest("http://localhost/api/gym/profile", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Apex Studio Pro",
            brandColor: "#10b981",
            tagline: "Stronger daily",
            slug: "apex-studio-pro",
          }),
        }),
      );
      expect(putRes.status).toBe(200);
      const putData = await putRes.json();
      expect(putData.name).toBe("Apex Studio Pro");
      expect(putData.slug).toBe("apex-studio-pro");
      expect(putData.accountId).toBeUndefined();
      expect(putData.logoStorageKey).toBeUndefined();
    });

    it("restricts ADMIN (and legacy ADMIN) from slug edits", async () => {
      for (const userId of ["admin-a", "legacy-admin-a"]) {
        state.session = {
          user: { id: userId, role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
        };

        const profileSlugRes = await putGymProfileHandler(
          new NextRequest("http://localhost/api/gym/profile", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ slug: "hijacked-slug" }),
          }),
        );
        expect(profileSlugRes.status).toBe(403);

        const patchSlugRes = await patchGymSlugHandler(
          new NextRequest("http://localhost/api/gym/slug", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ slug: "hijacked-slug" }),
          }),
        );
        expect(patchSlugRes.status).toBe(403);
      }

      state.session = {
        user: { id: "admin-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      };
      const availRes = await getGymSlugHandler(
        new NextRequest("http://localhost/api/gym/slug?slug=brand-new-slug"),
      );
      expect(availRes.status).toBe(200);
    });

    it("limits MANAGER to operational contact fields and omits financial settings", async () => {
      state.session = {
        user: { id: "manager-a1", role: "SUB_ADMIN", isSuperAdmin: false, mustChangePassword: false },
      };

      const getRes = await getGymProfileHandler(
        new NextRequest("http://localhost/api/gym/profile"),
      );
      expect(getRes.status).toBe(200);
      const data = await getRes.json();
      expect(data.permissions.canEditOperationalInfo).toBe(true);
      expect(data.permissions.canEditBranding).toBe(false);
      expect(data.permissions.canEditFinancialSettings).toBe(false);
      expect(data.chargeAdmissionFee).toBeUndefined();

      const okContact = await putGymProfileHandler(
        new NextRequest("http://localhost/api/gym/profile", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: "9999988888" }),
        }),
      );
      expect(okContact.status).toBe(200);

      const deniedBranding = await putGymProfileHandler(
        new NextRequest("http://localhost/api/gym/profile", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ brandColor: "#000000" }),
        }),
      );
      expect(deniedBranding.status).toBe(403);
    });

    it("denies RECEPTIONIST, TRAINER, STAFF, MEMBER, and cross-tenant gym spoofing", async () => {
      for (const [id, role] of [
        ["reception-a1", "STAFF"],
        ["trainer-a1", "STAFF"],
        ["staff-a1", "STAFF"],
        ["member-user", "MEMBER"],
      ] as const) {
        state.session = {
          user: { id, role, isSuperAdmin: false, mustChangePassword: false },
        };

        const getRes = await getGymProfileHandler(
          new NextRequest("http://localhost/api/gym/profile"),
        );
        expect(getRes.status).toBe(403);

        const putRes = await putGymProfileHandler(
          new NextRequest("http://localhost/api/gym/profile", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Unauthorized" }),
          }),
        );
        expect(putRes.status).toBe(403);
      }

      state.session = {
        user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
      };
      const crossTenantRes = await getGymProfileHandler(
        new NextRequest(`http://localhost/api/gym/profile?gymId=${GYM_B1}`),
      );
      expect(crossTenantRes.status).toBe(403);

      const spoofBodyRes = await putGymProfileHandler(
        new NextRequest("http://localhost/api/gym/profile", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "X", accountId: ACCOUNT_B }),
        }),
      );
      expect(spoofBodyRes.status).toBe(400);
    });

    it("grants Super Admin read-only oversight parity on GET /api/gym/profile without write access", async () => {
      state.session = {
        user: {
          id: "super-admin",
          role: "ADMIN",
          isSuperAdmin: true,
          mustChangePassword: false,
        },
      };

      const oversightGet = await getGymProfileHandler(
        new NextRequest(`http://localhost/api/gym/profile?gymId=${GYM_B1}`),
      );
      expect(oversightGet.status).toBe(200);
      const oversightJson = await oversightGet.json();
      expect(oversightJson.permissions).toEqual({
        role: null,
        isSuperAdminView: true,
        canEditOperationalInfo: false,
        canEditProfile: false,
        canEditBranding: false,
        canManageLogo: false,
        canEditSlug: false,
        canEditFinancialSettings: false,
      });
      expect(oversightJson.accountId).toBeUndefined();
      expect(oversightJson.logoStorageKey).toBeUndefined();
      expect(oversightJson.chargeAdmissionFee).toBeUndefined();

      const deniedPut = await putGymProfileHandler(
        new NextRequest(`http://localhost/api/gym/profile?gymId=${GYM_B1}`, {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "10.0.0.99",
          },
          body: JSON.stringify({ name: "Super Admin Mutate Attempt" }),
        }),
      );
      expect(deniedPut.status).toBe(403);
    });

    it("rolls back slug update atomically if profile setting write fails inside PUT /api/gym/profile", async () => {
      state.session = {
        user: {
          id: "owner-a",
          role: "ADMIN",
          isSuperAdmin: false,
          mustChangePassword: false,
        },
      };

      const prismaMock = getMockPrisma();
      prismaMock.setting.upsert.mockRejectedValueOnce(
        new Error("Simulated settings failure"),
      );

      await expect(
        putGymProfileHandler(
          new NextRequest(`http://localhost/api/gym/profile?gymId=${GYM_A1}`, {
            method: "PUT",
            headers: {
              "content-type": "application/json",
              "x-forwarded-for": "10.0.0.100",
            },
            body: JSON.stringify({
              slug: "apex-partial-should-rollback",
              memberCodePrefix: "BROKEN-",
            }),
          }),
        ),
      ).rejects.toThrow("Simulated settings failure");

      expect(state.gyms.get(GYM_A1)?.slug).toBe("apex-main");
      expect(state.gyms.get(GYM_A1)?.publicBookSlug).toBe("apex-main");
    });
  });
});
